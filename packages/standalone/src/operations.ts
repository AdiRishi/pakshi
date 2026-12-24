import { setTimeout as sleep } from "node:timers/promises";

import {
  attempt,
  checkTarget,
  DeploymentError,
  issuePasswordReset,
  loadBuild,
  openSession,
  originOf,
  run,
  storage,
  syncAddresses,
  type Target,
} from "@repo/deploy";
import { normalizeDomain } from "@repo/hostnames";
import { readDeployment, type Operation } from "@repo/recovery-kit";
import { restoreSource } from "@repo/site-build";
import { HealthProblem } from "@repo/studio-contract";
import type * as Studio from "@repo/studio-contract/site";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { cloudflareHost, type OpenHost, type StandaloneHost } from "./host.ts";
import { saveStaffHeader } from "./staff.ts";
import { builds } from "./workers.ts";

const openLive = Effect.fnUntraced(function* ({ accountId, name }: Target, openHost: OpenHost) {
  const session = yield* openSession({ accountId, name }, openHost, "existing");
  const { host, history, hold } = session;
  const releases = yield* attempt(history.releases);
  const release = releases.findLast(({ status }) => status === "live");
  const installed = yield* session.output;
  if (!release || !installed)
    return yield* new DeploymentError({
      message: `The first deployment of ${name} did not finish. Deploy it again, or delete what exists with pakshi destroy.`,
    });
  if (releases.some(({ status }) => status === "pending"))
    return yield* new DeploymentError({
      message: `The last deployment of ${name} did not finish. Deploy it again first.`,
    });
  const token = Redacted.value(installed.staffToken);
  return {
    host,
    history,
    hold,
    release,
    installed,
    token,
    authorization: `Bearer ${token}`,
    build: yield* attempt(() => loadBuild(host, release.buildId)),
  };
});

export function resetStaffPassword(
  target: Target & { email: string },
  openHost: OpenHost = cloudflareHost,
) {
  return run(
    Effect.gen(function* () {
      const { host, token, authorization } = yield* openLive(target, openHost);
      const { directory } = yield* attempt(() => saveStaffHeader(target, token));
      return yield* attempt(() =>
        issuePasswordReset({
          staff: host.staff,
          email: target.email,
          directory,
          authorization,
        }),
      );
    }),
  );
}

const decodeProblems = Schema.decodeUnknownSync(Schema.Array(HealthProblem));

/** Asks the live Runtime what needs a person, with the messages meant for the operator. */
export function readStatus(
  target: Target,
  openHost: OpenHost = cloudflareHost,
): Promise<readonly Studio.HealthProblem[]> {
  return run(
    Effect.gen(function* () {
      const { host, authorization } = yield* openLive(target, openHost);
      return yield* attempt(async () => {
        const response = await fetch(new URL("/api/jobs/health", host.staff), {
          method: "POST",
          headers: { authorization, "Content-Type": "application/json" },
          body: "null",
          redirect: "error",
        });
        if (!response.ok)
          throw new Error(`The Runtime could not report its health (HTTP ${response.status}).`);
        return decodeProblems(await response.json());
      });
    }),
  );
}

/** Inspecting a site also saves the header for its staff API, so that a new checkout can use it. */
export function readStandalone(
  target: Target,
  operation: Operation,
  openHost: OpenHost = cloudflareHost,
) {
  return run(
    Effect.gen(function* () {
      const { host, history, installed, release, token, build } = yield* openLive(target, openHost);
      const { runtime: runtimeVersion = "local", databaseId, filesBucketName } = installed;
      const report = yield* attempt(() =>
        readDeployment(
          operation,
          { ...host.auth, databaseId, filesBucketName },
          {
            host: "standalone",
            project: target.name,
            environment: "production",
            runtimeVersion,
            deployment: release.deployment,
          },
          build,
        ),
      );
      if (operation.action !== "inspect") return report;
      const { headerFile } = yield* attempt(() => saveStaffHeader(target, token));
      const settings = yield* attempt(history.settings);
      return { ...report, mode: settings?.mode, staff: host.staff + "/", headerFile };
    }),
  );
}

/**
 * Saves the source of the release that visitors have. It asks Cloudflare and not the deployment
 * record, so it also works while a deployment is unfinished.
 */
export async function pull(
  { folder, ...target }: Target & { folder: string },
  openHost: OpenHost = cloudflareHost,
) {
  checkTarget(target);
  const host = await openHost(target);
  const [buildId] = (await host.siteRelease())?.split(":") ?? [];
  if (!buildId) throw new Error(`No live release of ${target.name}.`);
  await restoreSource(await loadBuild(host, buildId), folder);
  return { buildId };
}

/** Deletes the site with its data. Repeating an interrupted call finishes it. */
export function destroy(target: Target, openHost: OpenHost = cloudflareHost) {
  return run(
    Effect.gen(function* () {
      const { host, stack } = yield* openSession(target, openHost, "existing");
      const existing = yield* stack.created;
      // A deployment that found a name taken has created only some of these.
      const stored = ["Data", "Builds", "Files"].filter((id) => existing.includes(id));
      const emptied = { forceDestroy: true };
      if (stored.length)
        yield* stack.apply(
          Effect.andThen(storage(target.name, emptied), builds(target.name, emptied)),
          stored,
        );
      yield* stack.destroy;
      yield* attempt(() => host.deleteDatabase());
    }),
  );
}

const openHostnames = Effect.fnUntraced(function* (target: Target, openHost: OpenHost) {
  const { host, hold, installed } = yield* openLive(target, openHost);
  const query = host.query(installed.databaseId);
  return { host, sync: (main?: string) => attempt(() => syncAddresses(host, query, hold, main)) };
});

/** A new hostname needs a DNS record and a certificate before it answers. */
async function answers({ hostnames }: StandaloneHost, hostname: string, seconds: number) {
  const reach = () =>
    fetch(originOf(hostname) + "/api/ready", {
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    }).then(
      (response) => response.ok,
      () => false,
    );
  for (let left = seconds; left > 0; left--) {
    if ((await hostnames.published(hostname)) && (await reach())) return true;
    await sleep(1000);
  }
  // A network that blocks other name servers can still reach the site.
  return reach();
}

export function addresses(target: Target, openHost: OpenHost = cloudflareHost) {
  return run(
    Effect.gen(function* () {
      const { sync } = yield* openHostnames(target, openHost);
      return yield* sync();
    }),
  );
}

/** Adds a hostname beside the others. The first one becomes the main one once it answers. */
export function attachHostname(
  { hostname: given, ...target }: Target & { hostname: string },
  openHost: OpenHost = cloudflareHost,
) {
  const hostname = normalizeDomain(given);
  return run(
    Effect.gen(function* () {
      const { host, sync } = yield* openHostnames(target, openHost);
      yield* attempt(() => host.hostnames.attach(hostname));
      const current = yield* sync();
      if (!(yield* attempt(() => answers(host, hostname, 60))))
        return { ...current, pending: hostname };
      return current.main === host.site ? yield* sync(originOf(hostname)) : current;
    }),
  );
}

/** Chooses where payments return to and what links in email show. */
export function chooseMainHostname(
  { hostname: given, ...target }: Target & { hostname: string },
  openHost: OpenHost = cloudflareHost,
) {
  return run(
    Effect.gen(function* () {
      const { host, sync } = yield* openHostnames(target, openHost);
      const chosen =
        given === new URL(host.site).host ? host.site : originOf(normalizeDomain(given));
      const { main, others } = yield* sync();
      if (chosen !== main && !others.includes(chosen))
        return yield* new DeploymentError({ message: `Attach ${given} to this site first.` });
      if (chosen !== host.site && !(yield* attempt(() => answers(host, given, 0))))
        return yield* new DeploymentError({
          message: `${given} does not answer yet. Wait for its certificate and try again.`,
        });
      return yield* sync(chosen);
    }),
  );
}

export function detachHostname(
  { hostname: given, ...target }: Target & { hostname: string },
  openHost: OpenHost = cloudflareHost,
) {
  const hostname = normalizeDomain(given);
  return run(
    Effect.gen(function* () {
      const { host, sync } = yield* openHostnames(target, openHost);
      const { main, others } = yield* sync();
      if (main === originOf(hostname))
        return yield* new DeploymentError({
          message: `${hostname} is the main address of ${target.name}. Choose another first with pakshi domain main. You can choose: ${others.map((origin) => new URL(origin).host).join(", ")}.`,
        });
      if (!others.includes(originOf(hostname)))
        return yield* new DeploymentError({ message: `${hostname} is not attached to this site.` });
      yield* attempt(() => host.hostnames.detach(hostname));
      return yield* sync();
    }),
  );
}
