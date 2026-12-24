import { setTimeout as sleep } from "node:timers/promises";

import { probe, verifyAssets } from "@repo/deploy";
import { releaseId as identify } from "@repo/module-plan";
import { refuseExposedSettings, type ReleaseBuild } from "@repo/release-format";
import { requiredWorkflows, type WorkflowRevision } from "@repo/workflow-protocol";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { syncAddresses } from "./addresses.ts";
import { attempt, DeploymentError } from "./attempt.ts";
import { loadBuild, loadWorkflow, saveBuild } from "./builds.ts";
import { environment, reservedSite, type EnvironmentRelease } from "./environment.ts";
import { cloudflareHost, type Host, type OpenHost } from "./host.ts";
import { assemble, buildModules, saveModules, type RuntimeBundle } from "./modules.ts";
import { runtimeClient, type Switch } from "./runtime.ts";
import { openSession, run } from "./session.ts";
import {
  selectSettings,
  type OperatorSettings,
  type RunningRelease,
  type Settings,
} from "./settings.ts";
import { saveStaffHeader } from "./staff.ts";
import { Replaced, type Query, type Release, type ReleaseSwitch } from "./store.ts";
import { runtimeName, type Target } from "./target.ts";

type Change =
  | {
      readonly build: ReleaseBuild;
      readonly mode: Settings["mode"];
      readonly settings: OperatorSettings;
    }
  | { readonly rollback: string | undefined; readonly settings: OperatorSettings };

/** Selects the build a rollback restores. Repeating an interrupted rollback selects it again. */
function rollbackBuild(releases: readonly Release[], buildId: string | undefined) {
  const deployed = releases.filter((release) => release.status === "live");
  const live = deployed.at(-1);
  const pending = releases.findLast((release) => release.status === "pending");
  if (buildId !== undefined) {
    if (deployed.some((release) => release.buildId === buildId)) return buildId;
  } else {
    const selected = pending
      ? pending.rollback
        ? pending
        : live
      : deployed.findLast((release) => release.buildId !== live?.buildId);
    if (selected) return selected.buildId;
  }
  throw new Error("Select an earlier build deployed to this site to roll back.");
}

function reason(cause: Cause.Cause<unknown>) {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : String(error);
}

function releaseId(buildId: string, deployment: number) {
  return buildId + ":" + deployment;
}

const toSwitch = ({ buildId, deployment, revision }: ReleaseSwitch): Switch => ({
  release: releaseId(buildId, deployment),
  deployment,
  revision,
});

const readRequired = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      name: Schema.NonEmptyString,
      revision: Schema.NonEmptyString,
      sdk: Schema.NonEmptyString,
      release: Schema.NullOr(Schema.String),
    }),
  ),
);
type RequiredWorkflow = ReturnType<typeof readRequired>[number];

/** The workflows that can start or are open. An environment without tables has never run one. */
async function readWorkflows(
  query: Query,
  environment: string,
): Promise<readonly RequiredWorkflow[]> {
  const tables = await query(
    "SELECT name FROM sqlite_schema WHERE name IN ('workflow_catalogue', 'workflow_runs')",
  );
  if (tables.length < 2) return [];
  return readRequired(await query(requiredWorkflows, environment));
}

const readSwitches = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      release: Schema.NonEmptyString,
      deployment: Schema.Int,
      revision: Schema.NonEmptyString,
      status: Schema.String,
    }),
  ),
);

/** The deployments that the Runtime knows. It keeps them with the site's own data. */
async function readDeployments(query: Query) {
  const tables = await query("SELECT name FROM sqlite_schema WHERE name = 'runtime_deployments'");
  if (!tables.length) return [];
  return readSwitches(
    await query(`SELECT version AS release, number AS deployment, release AS revision, status
      FROM runtime_deployments`),
  );
}

/**
 * The record follows what visitors have, never the other way round. A deployment can stop after
 * it replaced the Site Worker and before it wrote that down, and a restored record can be older
 * than the site.
 */
async function follow(host: Host, recorded: readonly Release[], seen: string | undefined) {
  const releases = recorded.map((release): Release => {
    if (release.status !== "pending") return release;
    return { ...release, status: toSwitch(release).release === seen ? "live" : "cancelled" };
  });
  const [buildId, deployment] = seen?.split(":") ?? [];
  if (!buildId || recorded.some((release) => toSwitch(release).release === seen)) return releases;
  const { config } = await loadBuild(host, buildId);
  const { id: revision } = await identify(config);
  const unknown: Release = {
    deployment: Number(deployment),
    buildId,
    revision,
    config,
    status: "live",
    rollback: false,
  };
  return [...releases, unknown].sort((a, b) => a.deployment - b.deployment);
}

async function selectWorkflows(
  host: Host,
  required: readonly RequiredWorkflow[],
  { workflows = [] }: ReleaseBuild,
) {
  const pins = new Map<string, WorkflowRevision>();
  const code = new Map(workflows.map(({ revision, bytes }) => [revision, bytes]));
  // The live release can start a run until the new one takes over.
  for (const pin of [...workflows, ...required]) {
    pins.set(pin.name + ":" + pin.revision, pin);
    if (!code.has(pin.revision)) code.set(pin.revision, await loadWorkflow(host, pin.revision));
  }
  return { pins: [...pins.values()], code };
}

/** What the site says about itself. It asks the Runtime, so this also tests their connection. */
async function askSite(site: string) {
  const response = await fetch(new URL("/api/ready", site), {
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
  if (!response?.ok) return;
  const [build, , version] = (await response.text()).split(":");
  return { build, version };
}

const deadline = 60_000;

/**
 * Waits until the site's own calls reach the new Runtime. They change over a little later than
 * the Runtime's public address, and a new Site Worker must not call the old Runtime.
 */
async function reachThroughSite(site: string, version: string) {
  const started = Date.now();
  let reached = 0;
  let answered = false;
  while (Date.now() - started < deadline) {
    const answer = await askSite(site);
    answered ||= answer !== undefined;
    reached = answer?.version === version ? reached + 1 : 0;
    if (reached === 5) return;
    // A site that cannot answer at all must still accept the deployment that repairs it.
    if (!answered && Date.now() - started > deadline / 4) return;
    await sleep(250);
  }
  throw new Error(
    "The live site still reaches the previous Runtime, so its pages were not replaced. The live release keeps working. Run the command again.",
  );
}

/** Waits until visitors get this build and it reaches this Runtime. */
async function confirmSite(site: string, build: string, version: string | undefined) {
  const started = Date.now();
  // Cloudflare can keep sending visitors to the old pages for more than a minute.
  while (Date.now() - started < 2 * deadline) {
    const answer = await askSite(site);
    if (answer?.build === build && (!version || answer.version === version)) return;
    await sleep(1000);
  }
  throw new Error(`Visitors do not get the new build at ${site} yet.`);
}

const release = Effect.fnUntraced(function* (
  target: Target & RuntimeBundle,
  change: Change,
  openHost: OpenHost,
) {
  const { accountId, name } = target;
  // A module that cannot start must stop a deployment before it creates anything.
  const modules =
    "build" in change
      ? yield* attempt(() => buildModules(target, change.build.config))
      : new Map<string, string>();
  const session = yield* openSession(
    { accountId, name },
    openHost,
    "build" in change ? "create" : "existing",
  );
  const { host, history } = session;
  const installed = yield* session.output;
  const recorded = yield* attempt(history.releases);
  const seen = recorded.length
    ? yield* attempt(() => host.siteRelease()).pipe(
        Effect.mapError(
          (cause) =>
            new DeploymentError({
              message: `Cloudflare did not say which release visitors have, so nothing was changed. ${reason(Cause.fail(cause))} Run the command again.`,
              cause,
            }),
        ),
      )
    : undefined;
  const releases = yield* attempt(() => follow(host, recorded, seen));
  const saved = yield* attempt(history.settings);
  const current = releases.findLast(({ status }) => status === "live");
  if (!("build" in change) && !current)
    return yield* new DeploymentError({ message: `Deploy ${name} before changing it.` });

  const load = (id: string) => attempt(() => loadBuild(host, id));
  const live = current && (yield* load(current.buildId));
  const rollback = "rollback" in change;
  let build: ReleaseBuild;
  if ("build" in change) build = change.build;
  else build = yield* load(yield* attempt(async () => rollbackBuild(recorded, change.rollback)));

  const { config } = build;
  const switches = installed
    ? yield* attempt(() => readDeployments(host.query(installed.databaseId)))
    : [];
  const deployment =
    Math.max(0, ...[...releases, ...switches].map((earlier) => earlier.deployment)) + 1;
  const revision = yield* attempt(() => identify(config));
  // The installed Runtime may be broken or gone, so nothing before the new one depends on it.
  const required = installed
    ? yield* attempt(() => readWorkflows(host.query(installed.databaseId), runtimeName(name)))
    : [];
  const workflows = yield* attempt(() => selectWorkflows(host, required, build));

  // Until this release is confirmed, the Runtime also answers the live one and the ones that
  // open workflow runs started with.
  const running = releases.filter(
    (release) => release === current || required.some((run) => run.release === release.revision),
  );
  const deployed = new Map<string, RunningRelease>([[revision.id, { config }]]);
  for (const { revision: id, status, deployment: number, ...release } of running.toReversed()) {
    if (deployed.has(id)) continue;
    const name =
      release.buildId === current?.buildId && status === "live"
        ? "The live release"
        : `Deployment ${number}, which an open workflow run uses,`;
    deployed.set(id, { config: release.config, name });
  }
  const mode = "mode" in change ? change.mode : (saved?.mode ?? "production");
  const { providers, own, values } = yield* attempt(() =>
    selectSettings(mode, saved?.values ?? {}, change.settings, [...deployed.values()], {
      build,
      live,
    }),
  );
  // A build that was live before can't be edited any more, and may have to come back.
  if (!releases.some(({ buildId, status }) => status === "live" && buildId === build.id))
    yield* attempt(async () => refuseExposedSettings(build, own.site));
  const source = yield* attempt(() =>
    assemble(host, target, [...deployed.values()], modules, providers),
  );

  // Open pages can come from the release before this build.
  const retained: ReleaseBuild[] = [];
  const previous = releases.findLast(
    ({ buildId, status }) => status === "live" && buildId !== build.id,
  );
  const serving = new Set(
    releases
      .slice(previous ? releases.indexOf(previous) : 0)
      .filter(({ status }) => status !== "cancelled")
      .map(({ buildId }) => buildId),
  );
  serving.delete(build.id);
  for (const id of serving) retained.push(id === live?.id ? live : yield* load(id));

  const record = { deployment, buildId: build.id, revision: revision.id, rollback };
  const label = releaseId(build.id, deployment);
  let begun: ReturnType<typeof runtimeClient> | undefined;
  const connect = (connection: { token: string; version: string | undefined }) =>
    runtimeClient({
      name: runtimeName(name),
      staff: host.staff,
      token: connection.token,
      version: connection.version,
    });
  /** Writes down which of the earlier deployments visitors have, before anything builds on it. */
  async function catchUp(runtime: ReturnType<typeof runtimeClient>) {
    const open = new Map<string, Switch>();
    for (const release of recorded)
      if (release.status === "pending") open.set(toSwitch(release).release, toSwitch(release));
    for (const { status, ...earlier } of switches)
      if (status === "pending") open.set(earlier.release, earlier);
    const reached = seen && open.get(seen);
    for (const earlier of open.values()) if (earlier !== reached) await runtime.cancel(earlier);
    if (reached) await runtime.confirm(reached);
    for (const release of releases) {
      if (recorded.includes(release)) continue;
      const { deployment: number, config: known, status } = release;
      if (!recorded.some((earlier) => earlier.deployment === number))
        await history.start(release, (await identify(known)).definition);
      if (status !== "pending") await history.finish(release, status);
    }
  }

  const steps = {
    async prepare(connection: { token: string; version: string | undefined }) {
      const runtime = connect(connection);
      await saveBuild(host, build);
      await session.hold();
      // Until it is promoted, only this command can reach the new Runtime.
      if (connection.version) await host.stageRuntime(connection.version);
      await runtime.initialize(runtimeName(name));
      await session.hold();
      // Only code that the database has accepted, so an older checkout can't replace a newer module.
      await saveModules(host, config, modules);
      await catchUp(runtime);
      await runtime.prepare(revision);
      // The live release uses the new values from here. If this deployment stops later, the next
      // one must not bring back a value that the operator has replaced.
      await history.saveSettings({ mode, values });
      if (connection.version) {
        await session.hold();
        await host.promoteRuntime(connection.version);
        if (releases.length) await reachThroughSite(host.site, connection.version);
      }
      await history.start(record, revision.definition);
      begun = runtime;
      await runtime.begin(toSwitch(record));
      // The pages are replaced next.
      await session.hold();
    },
    async confirm(connection: { token: string; version: string | undefined }) {
      const runtime = connect(connection);
      await verifyAssets({ site: host.site, build });
      await confirmSite(host.site, build.id, connection.version);
      await probe(fetch, new URL(host.site), {});
      await runtime.confirm(toSwitch(record));
      await runtime.selectWorkflows(build.workflows ?? [], deployment);
    },
  };

  /** After a failure, finds out which release visitors have, and writes that down. */
  async function settleUp(runtime: ReturnType<typeof runtimeClient>) {
    await session.hold();
    if ((await host.siteRelease()) !== label) {
      await runtime.cancel(toSwitch(record));
      await history.finish(record, "cancelled");
      return "";
    }
    await runtime.confirm(toSwitch(record));
    await runtime.selectWorkflows(build.workflows ?? [], deployment);
    await history.finish(record, "live");
    return "The new release is live, because the site has already changed. Run the command again to finish and check it.";
  }

  const selected: EnvironmentRelease = {
    name,
    host,
    directory: session.directory,
    build,
    providers,
    own,
    id: label,
    deployment,
    source,
    revision: revision.id,
    workflows,
    retained,
  };
  // Every name must be free before the first Worker goes up.
  if (!releases.length) yield* session.checkNames(environment(selected, steps));
  if (!(yield* attempt(() => host.workerExists(name))))
    yield* session.apply(reservedSite({ name, host }), ["Site"]);
  yield* session.apply(environment(selected, steps)).pipe(
    Effect.tapCause((cause) => {
      const runtime = begun;
      if (!runtime) return Effect.void;
      return attempt(() => settleUp(runtime)).pipe(
        Effect.catch(({ cause }) =>
          Effect.succeed(
            cause instanceof Replaced
              ? cause.message
              : "Studio and background jobs can stay paused until a deployment finishes. Run the command again.",
          ),
        ),
        Effect.flatMap((outcome) =>
          outcome && outcome !== reason(cause)
            ? new DeploymentError({ message: `${reason(cause)}\n${outcome}`, cause })
            : Effect.void,
        ),
      );
    }),
  );

  const output = yield* session.output;
  if (!output)
    return yield* new DeploymentError({ message: "The deployment did not record its resources." });
  const { databaseId, runtimeVersion } = output;
  const addresses = yield* attempt(() => syncAddresses(host, host.query(databaseId), session.hold));
  yield* attempt(() => history.finish(record, "live"));
  const { headerFile } = yield* attempt(() =>
    saveStaffHeader({ accountId, name }, Redacted.value(output.staffToken)),
  );
  return {
    accountId,
    name,
    buildId: build.id,
    deployment,
    site: host.site + "/",
    staff: host.staff + "/",
    main: addresses.main,
    otherAddresses: addresses.others,
    runtimeVersion,
    databaseId,
    headerFile,
  };
});

export function deploy(
  {
    build,
    mode,
    settings,
    ...target
  }: Target & RuntimeBundle & Extract<Change, { build: ReleaseBuild }>,
  openHost: OpenHost = cloudflareHost,
) {
  return run(release(target, { build, mode, settings }, openHost));
}

export function rollback(
  {
    buildId,
    settings,
    ...target
  }: Target & RuntimeBundle & { buildId?: string | undefined; settings: OperatorSettings },
  openHost: OpenHost = cloudflareHost,
) {
  return run(release(target, { rollback: buildId, settings }, openHost));
}
