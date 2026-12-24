import {
  attempt,
  checkTarget,
  hostnames as shared,
  issuePasswordReset,
  loadBuild,
  openLive,
  openSession,
  run,
  storage,
  type Target,
} from "@repo/deploy";
import { readDeployment, type Operation } from "@repo/recovery-kit";
import { restoreSource } from "@repo/site-build";
import { HealthProblem } from "@repo/studio-contract";
import type * as Studio from "@repo/studio-contract/site";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { cloudflareHost, type OpenHost } from "./host.ts";
import { saveStaffHeader } from "./staff.ts";
import { builds } from "./workers.ts";

const operator = (token: Redacted.Redacted<string>) => `Bearer ${Redacted.value(token)}`;

export function resetStaffPassword(
  target: Target & { email: string },
  openHost: OpenHost = cloudflareHost,
) {
  return run(
    Effect.gen(function* () {
      const { host, installed } = yield* openLive(target, openHost);
      const authorization = operator(installed.staffToken);
      const { directory } = yield* attempt(() => saveStaffHeader(target, authorization));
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
      const { host, installed } = yield* openLive(target, openHost);
      return yield* attempt(async () => {
        const response = await fetch(new URL("/api/jobs/health", host.staff), {
          method: "POST",
          headers: {
            authorization: operator(installed.staffToken),
            "Content-Type": "application/json",
          },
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
      const { host, history, installed, release } = yield* openLive(target, openHost);
      const build = yield* attempt(() => loadBuild(host, release.buildId));
      const { runtime: runtimeVersion = "local", databaseId, filesBucketName } = installed;
      const report = yield* attempt(() =>
        readDeployment(
          operation,
          { ...host.auth, databaseId, filesBucketName },
          {
            host: "standalone",
            project: target.name,
            runtimeVersion,
            deployment: release.deployment,
          },
          build,
        ),
      );
      if (operation.action !== "inspect") return report;
      const { headerFile } = yield* attempt(() =>
        saveStaffHeader(target, operator(installed.staffToken)),
      );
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

type Hostname = Target & { hostname: string };

export const addresses = (target: Target, openHost: OpenHost = cloudflareHost) =>
  shared.addresses(target, openHost);
export const attachHostname = (input: Hostname, openHost: OpenHost = cloudflareHost) =>
  shared.attachHostname(input, openHost);
export const chooseMainHostname = (input: Hostname, openHost: OpenHost = cloudflareHost) =>
  shared.chooseMainHostname(input, openHost);
export const detachHostname = (input: Hostname, openHost: OpenHost = cloudflareHost) =>
  shared.detachHostname(input, openHost);
