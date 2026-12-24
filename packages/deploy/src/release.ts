import { setTimeout as sleep } from "node:timers/promises";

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
import { environment, type EnvironmentRelease } from "./environment.ts";
import type { Host, OpenHost, RuntimeId, Storage } from "./host.ts";
import { databaseGone, hasData, unfinishedRestore } from "./live.ts";
import {
  assemble,
  buildModules,
  checkReleases,
  saveModules,
  type RuntimeBundle,
} from "./modules.ts";
import { probe, verifyAssets } from "./probes.ts";
import { runtimeClient, type Switch } from "./runtime.ts";
import { openSession, run, type Output } from "./session.ts";
import {
  selectSettings,
  type OperatorSettings,
  type RunningRelease,
  type Settings,
} from "./settings.ts";
import { Replaced, type Query, type Release, type ReleaseSwitch } from "./store.ts";
import type { Target } from "./target.ts";

/** What a backup puts into a site, after its database exists and before its Runtime starts. */
export interface SavedData {
  /** Names this backup and no other. */
  readonly digest: string;
  /** The last deployment in the backup. The new one gets a higher number. */
  readonly deployment: number;
  readonly isEmpty: (storage: Storage) => Promise<boolean>;
  /** Tells the operator what to expect. A site that was live before can have settings. */
  readonly announce: (known: Settings | undefined, before: boolean) => void;
  /** Loads what an earlier try has not loaded yet. */
  readonly load: (storage: Storage) => Promise<void>;
}

export type Change =
  | {
      readonly build: ReleaseBuild;
      /** Makes a new site a test site, which sends no real email and stays one. */
      readonly simulated: boolean;
      readonly settings: OperatorSettings;
      readonly saved?: SavedData;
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
export async function askSite(site: string) {
  const response = await fetch(new URL("/api/ready", site), {
    cache: "no-store",
    // An address that only leads to the site is not the site.
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
  if (!response?.ok) return;
  const [build, environment, runtime] = (await response.text()).split(":");
  return { build, environment, runtime };
}

/** Waits until visitors get this build and it reaches this Runtime. */
async function confirmSite({ site }: Host, build: string, runtime: RuntimeId) {
  const started = Date.now();
  // Cloudflare can keep sending visitors to the old pages for more than a minute.
  while (Date.now() - started < 120_000) {
    const answer = await askSite(site);
    if (answer?.build === build && (!runtime || answer.runtime === runtime)) return;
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
  // Standard output is for the result.
  const progress = target.report ?? console.error;
  if ("build" in change) progress("Checking the modules.");
  // A module that cannot start must stop a deployment before it creates anything.
  const modules =
    "build" in change
      ? yield* attempt(() => buildModules(target, change.build.config))
      : new Map<string, string>();
  progress("Reading the deployment record.");
  const session = yield* openSession(
    { accountId, name },
    openHost,
    "build" in change ? "create" : "existing",
  );
  const { host, history } = session;
  const saved = "build" in change ? change.saved : undefined;
  const known = yield* attempt(history.settings);
  const installed = yield* attempt(() => host.findStorage());
  const earlier = yield* session.output;
  const restoring =
    installed && installed.databaseId === earlier?.databaseId ? undefined : known?.restoring;
  if (saved) {
    if (
      installed &&
      restoring !== saved.digest &&
      !(yield* attempt(() => saved.isEmpty(installed)))
    )
      return yield* hasData(name, { restoring, live: earlier !== undefined });
    saved.announce(known, earlier !== undefined);
  } else {
    if (!installed && earlier) return yield* databaseGone(host, earlier);
    if (restoring) return yield* unfinishedRestore(name);
  }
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
  const current = releases.findLast(({ status }) => status === "live");
  const simulated = "build" in change && change.simulated;
  if (simulated && current && known?.mode === "production")
    return yield* new DeploymentError({
      message: `${name} sends real email, so it cannot become a test site. Deploy the test site under a name of its own.`,
    });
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
    Math.max(
      saved?.deployment ?? 0,
      ...[...releases, ...switches].map((earlier) => earlier.deployment),
    ) + 1;
  const revision = yield* attempt(() => identify(config));
  // The installed Runtime may be broken or gone, so nothing before the new one depends on it.
  const required = installed
    ? yield* attempt(() => readWorkflows(host.query(installed.databaseId), host.environment))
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
  // A test site stays one, so that a forgotten option never sends real email.
  const mode = simulated || known?.mode === "simulated" ? "simulated" : "production";
  const note = saved && { restoring: saved.digest };
  const { source, runtimeOnly } = yield* attempt(() =>
    assemble(host, target, [...deployed.values()], modules),
  );
  const held = yield* attempt(() => host.runtimeOnly.list());
  const { providers, own, values, moved, kept } = yield* attempt(() =>
    selectSettings(
      mode,
      known?.values ?? {},
      change.settings,
      [...deployed.values()],
      { build, live },
      { runtimeOnly, held },
    ),
  );
  // A build that was live before can't be edited any more, and may have to come back.
  if (!releases.some(({ buildId, status }) => status === "live" && buildId === build.id))
    yield* attempt(async () => refuseExposedSettings(build, own.site));
  const given = { ...providers.settings, ...moved };
  yield* attempt(() =>
    checkReleases(source, [...deployed.values()], { mode, settings: given }, kept),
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
  let created: Output | undefined;
  const connect = async ({ staffToken, runtime: id }: Output) =>
    runtimeClient({ send: await host.connect(id), token: Redacted.value(staffToken), id });
  /** Writes down which of the earlier deployments visitors have, before anything builds on it. */
  async function catchUp(runtime: ReturnType<typeof runtimeClient>) {
    const open = new Map<string, Switch>();
    for (const release of recorded)
      if (release.status === "pending") open.set(toSwitch(release).release, toSwitch(release));
    for (const { status, ...earlier } of switches)
      if (status === "pending") open.set(earlier.release, earlier);
    for (const earlier of open.values())
      if (earlier.release !== seen) await runtime.cancel(earlier);
    // A database from a backup doesn't know a deployment that came after it.
    const reached = switches.find(
      ({ release, status }) => release === seen && status === "pending",
    );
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
    async prepare(output: Output) {
      progress("Checking the release against the stored data.");
      await saveBuild(host, build);
      await session.hold();
      await saved?.load(output);
      const runtime = await connect(output);
      await runtime.initialize(host.environment);
      await session.hold();
      // Only code that the database has accepted, so an older checkout can't replace a newer module.
      await saveModules(host, config, modules);
      await catchUp(runtime);
      const unread = await runtime.prepare(revision, {
        rollback,
        given:
          mode === "simulated"
            ? []
            : Object.keys(change.settings).filter(
                (setting) => change.settings[setting] && !Object.hasOwn(own.site, setting),
              ),
      });
      if (unread.length) {
        const problem = `This release does not read ${unread.join(", ")}. Check the spelling`;
        // The new Runtime would take over a key that nothing has tried.
        if (unread.some((setting) => runtimeOnly.some((prefix) => setting.startsWith(prefix))))
          throw new Error(`${problem}, or leave it out. The site keeps the settings it had.`);
        progress(problem + ".");
      }
      // The live release can use the new values from here. If this deployment stops later, the
      // next one must not bring back a value that the operator has replaced.
      await history.saveSettings({ mode, values, ...note });
      if (output.runtime) {
        await session.hold();
        await host.takeOver?.(output.runtime, releases.length > 0);
      }
      await history.start(record, revision.definition);
      begun = runtime;
      await runtime.begin(toSwitch(record));
      await session.hold();
      progress("Replacing the pages.");
    },
    async confirm(output: Output, site?: string) {
      created = output;
      progress("Checking that visitors get the new release.");
      const runtime = begun ?? (await connect(output));
      await host.switchTo?.(
        { buildId: build.id, deployment, site, runtime: output.runtime },
        session.hold,
      );
      await verifyAssets(host.site, build);
      await confirmSite(host, build.id, output.runtime);
      await probe(fetch, new URL(host.site));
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
    directory: session.directory,
    build,
    providers,
    own,
    runtimeOnly: [...Object.keys(moved), ...kept],
    id: label,
    deployment,
    source,
    revision: revision.id,
    workflows,
    retained,
  };
  const resources = environment(host, selected, steps);
  // From here, only the same restore can go on, and it keeps a test site from sending real email.
  if (saved)
    yield* attempt(() => history.saveSettings({ mode, values: known?.values ?? {}, ...note }));
  progress("Uploading the Runtime.");
  if (host.claim) yield* host.claim(session.stack, resources, !releases.length);
  yield* attempt(session.hold);
  yield* attempt(() => host.runtimeOnly.stage(moved, kept));
  // Alchemy still takes a database for its own that somebody has deleted.
  const undo = saved && !installed ? yield* session.stack.forget("Data") : undefined;
  yield* session.stack.apply(resources).pipe(
    Effect.tapCause(() =>
      undo
        ? attempt(() => host.findStorage()).pipe(
            Effect.flatMap((created) => (created ? Effect.void : undo)),
            Effect.ignore,
          )
        : Effect.void,
    ),
    // Alchemy only reports this once everything else has gone through.
    Effect.catchTag("DestroyError", ({ failures, blocked }) => {
      const left = [...failures, ...blocked].map(({ fqn }) => fqn).join(", ");
      progress(
        `The release is live, but these could not be deleted: ${left}. The next deployment tries again.`,
      );
      return created ? session.saveOutput(created) : Effect.void;
    }),
    Effect.catchCause((cause) => {
      const failed = Effect.failCause(cause);
      const runtime = begun;
      if (!runtime) return failed;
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
            ? new DeploymentError({
                message: `${reason(cause)}\n${outcome}`,
                cause: Cause.squash(cause),
                outcome,
              })
            : failed,
        ),
      );
    }),
  );

  const output = yield* session.output;
  if (!output)
    return yield* new DeploymentError({ message: "The deployment did not record its resources." });
  const { databaseId, runtime } = output;
  const addresses = yield* attempt(() => syncAddresses(host, host.query(databaseId), session.hold));
  yield* attempt(() => history.finish(record, "live"));
  return {
    accountId,
    name,
    buildId: build.id,
    deployment,
    site: host.site + "/",
    staff: host.staff + "/",
    main: addresses.main,
    otherAddresses: addresses.others,
    runtimeVersion: runtime,
    databaseId,
    staffToken: output.staffToken,
  };
});

/** Deploys a build, or an earlier one again. Repeating an interrupted call finishes it. */
export function deployRelease(target: Target & RuntimeBundle, change: Change, openHost: OpenHost) {
  return run(release(target, change, openHost));
}
