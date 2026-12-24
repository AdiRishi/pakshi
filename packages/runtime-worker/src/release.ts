import { InvalidRelease, type RuntimeModule } from "@pakshi/runtime";
import { moduleNames, releaseId, RuntimeConfig } from "@repo/module-plan";
import { settingPrefix, type Json } from "@repo/protocol";
import {
  localQueue,
  migrateModules,
  openRelease,
  type JobQueue,
  type Release,
} from "@repo/runtime-context";
import type { CallSite } from "@repo/site-callbacks/types";
import { sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import {
  currentDeployment,
  mainAddress,
  markSettled,
  markRan,
  mayHide,
  readProblems,
  saveProblems,
  servesSite,
} from "./deployments.ts";
import { workflowModules, type WorkflowBindings } from "./workflows.ts";

export interface Bindings extends WorkflowBindings {
  readonly DB: D1Database;
  readonly SITE_ORIGIN?: string;
  readonly MODE?: string;
  readonly STAFF_PROJECT?: string;
  readonly STAFF_ORIGIN?: string;
  /** The only release of a local site. A deployed one saves its releases in the database. */
  readonly CONFIG?: RuntimeConfig;
  readonly FILES: R2Bucket;
  readonly JOBS: JobQueue;
  readonly LIMITER: RateLimit;
  readonly IMAGES: ImagesBinding;
  /** Missing if the host did not set it. The release then refuses to open. */
  readonly MODULE_SECRET?: string;
  readonly RUN_ID: string;
  /** Where anyone reaches this Runtime, ending in a slash. */
  readonly PUBLIC_URL?: string;
  /** Set when this Runtime only checks the database, while another one owns the queue. */
  readonly CANDIDATE?: string;
  /** Set while a release is checked on another machine. The host has these settings. */
  readonly SAVED_SETTINGS?: readonly string[];
  /** Set by the host for a preview environment. */
  readonly PREVIEW?: boolean;
  readonly SITE?: { pakshi: CallSite } | undefined;
}

/** Names the release a caller belongs to. Without an ID it is the installed configuration. */
export interface Selection {
  readonly id?: string | undefined;
  /** The build and deployment of the calling site. */
  readonly label?: string | undefined;
  readonly deployment?: number | undefined;
  /** The deployment that made it live. It can bring back the same ID with its fields reordered. */
  readonly switched?: number | undefined;
}

export interface OpenRelease {
  readonly id: string;
  readonly config: RuntimeConfig;
  /** The bindings, with the site's main address as `SITE_ORIGIN`. */
  readonly env: Bindings;
  readonly release: Release;
}

/** The host passes on each setting of a module as a binding of the same name. */
function moduleSecrets(env: Bindings) {
  return Object.fromEntries(
    Object.entries(env).flatMap(([name, value]) =>
      name.startsWith("PAKSHI_") && Predicate.isString(value) ? [[name, value]] : [],
    ),
  );
}

const installed = new Map<string, RuntimeModule>();

/** Called by the assembled Runtime for each module the operator selected. */
export function install(module: RuntimeModule) {
  if (installed.has(module.name)) throw new Error(`Duplicate module: ${module.name}.`);
  installed.set(module.name, module);
}

/** How the names of the settings start that only the Runtime may have. */
export function runtimeOnlySettings() {
  return [...installed.values()].flatMap(({ name, runtimeOnlySettings: only }) =>
    only ? [settingPrefix(name)] : [],
  );
}

export function isLocal(env: Bindings) {
  return env.STAFF_PROJECT === "local" && !env.STAFF_ORIGIN;
}

/** The queue of a local site. It remembers its jobs when the Runtime starts again. */
export function localJobs({ DB, JOBS, RUN_ID }: Bindings) {
  return localQueue(DB, JOBS, RUN_ID);
}

export const decodeConfig = Schema.decodeUnknownSync(Schema.fromJsonString(RuntimeConfig), {
  onExcessProperty: "error",
});

async function readConfig(env: Bindings, id: string | undefined) {
  if (!id) return env.CONFIG ?? {};
  const saved = await env.DB.prepare("SELECT config FROM runtime_releases WHERE id=?")
    .bind(id)
    .first<string>("config");
  if (!saved) throw new Error("This release has not been prepared.");
  return decodeConfig(saved);
}

function build(env: Bindings, id: string, config: RuntimeConfig, { label, deployment }: Selection) {
  const modules = (config.modules ?? []).map(({ id: name, options }) => {
    const module = installed.get(name);
    if (!module) throw new MissingModule(name);
    return { module, options };
  });
  return Effect.runPromise(
    openRelease({
      db: env.DB,
      queue: isLocal(env) ? localJobs(env) : env.JOBS,
      files: env.FILES,
      limiter: env.LIMITER,
      images: env.IMAGES,
      moduleSecret: env.MODULE_SECRET ?? "",
      secrets: moduleSecrets(env),
      savedSecrets: env.SAVED_SETTINGS,
      environment: {
        id: env.RUN_ID,
        siteOrigin: env.SITE_ORIGIN ?? "",
        serves: (origin) => Effect.promise(() => servesSite(env.DB, origin)),
        publicUrl: env.PUBLIC_URL ?? "",
        mode: env.MODE === "simulated" ? "simulated" : "live",
        preview: env.PREVIEW === true,
        release: label ?? null,
      },
      site: config.site ?? { handlers: [], schedules: [] },
      modules,
      hostModules: workflowModules(env, {
        deployment,
        listed: isLocal(env) || !!env.WORKFLOW_REVISIONS?.length,
      }),
      problems: Effect.promise(() => readProblems(env.DB, id)),
    }),
  );
}

class MissingModule extends Error {
  readonly _tag = "InvalidRelease";

  constructor(id: string) {
    super(`This Runtime does not include the ${id} module. Upgrade the Runtime to install it.`);
  }
}

const addressLifetime = 60_000;
const addresses = new WeakMap<Bindings, { readonly origin: string; readonly until: number }>();

/** The operator can choose another main address without a deployment. */
export async function siteOrigin(env: Bindings) {
  if (!env.STAFF_ORIGIN) return env.SITE_ORIGIN;
  const known = addresses.get(env);
  if (known && known.until > Date.now()) return known.origin;
  const origin = (await mainAddress(env.DB)) ?? env.SITE_ORIGIN;
  if (origin) addresses.set(env, { origin, until: Date.now() + addressLifetime });
  return origin;
}

/** An isolate builds a release once for each caller, switch and address of the site. */
const opened = new WeakMap<Bindings, Map<string, OpenRelease>>();

export async function open(env: Bindings, selection: Selection = {}): Promise<OpenRelease> {
  const { label, deployment, switched } = selection;
  // The first request creates the tables, and has no release to name yet.
  const origin = selection.id === undefined ? env.SITE_ORIGIN : await siteOrigin(env);
  const key = JSON.stringify([selection.id, label, deployment, switched, origin]);
  const known = opened.get(env)?.get(key);
  if (known) return known;
  // Only a finished build is kept. Another request may not wait for this one's I/O.
  const config = await readConfig(env, selection.id);
  const id = selection.id ?? (await releaseId(config)).id;
  const bound = origin === undefined ? env : { ...env, SITE_ORIGIN: origin };
  const entry = { id, config, env: bound, release: await build(bound, id, config, selection) };
  const releases = opened.get(env) ?? new Map<string, OpenRelease>();
  opened.set(env, releases.set(key, entry));
  return entry;
}

/** Explains why a release cannot go live. Any other failure is unexpected. */
export const isInvalidRelease = Schema.is(
  Schema.TaggedStruct("InvalidRelease", { message: Schema.String }),
);

/** Removes what only earlier releases needed, now that this one is live. */
function settle({ DB }: Bindings, { id, release }: OpenRelease) {
  return release.settle().pipe(
    Effect.tapError(({ problems }) => Effect.promise(() => saveProblems(DB, id, problems))),
    Effect.andThen(Effect.promise(() => markSettled(DB, id))),
  );
}

export function settleNow(env: Bindings, live: OpenRelease) {
  const failed = (error: Error) => Effect.sync(() => console.error(error.message));
  return Effect.runPromise(Effect.catch(settle(env, live), failed));
}

/** Runs what is due for the live release. It settles a new one without a query of its own. */
export function tick(env: Bindings, live: OpenRelease) {
  return Effect.runPromise(
    live.release.tick({
      due: sql`EXISTS (SELECT 1 FROM runtime_releases WHERE id = ${live.id} AND settled = 0)`,
      run: settle(env, live),
    }),
  );
}

/** Asks every module here, because a release that was never confirmed can have open work too. */
async function checkDropped(db: D1Database, next: RuntimeConfig) {
  const kept = new Set(moduleNames(next));
  for (const { name, unfinished } of installed.values()) {
    if (!unfinished || kept.has(name)) continue;
    const ids = (await db.prepare(unfinished).raw<[string]>()).flat();
    if (ids.length)
      throw new InvalidRelease({
        message: `Keep ${name} until its open work is finished: ${ids.join(", ")}.`,
      });
  }
}

/** Migrates every module in this Runtime, because it may still run releases that use them. */
export function migrateInstalled({ DB }: Bindings) {
  return Effect.runPromise(migrateModules(DB, [...installed.values()]));
}

const optionsOf = ({ modules = [] }: RuntimeConfig, module: string) =>
  modules.find(({ id }) => id === module)?.options;

/** The modules that a release drops and that say what their absence means for their data. */
function droppedBy(config: RuntimeConfig, live: OpenRelease | undefined) {
  const kept = new Set(moduleNames(config));
  return (live?.config.modules ?? []).flatMap((module) => {
    const options = kept.has(module.id) ? null : installed.get(module.id)?.whenDropped;
    return options ? [{ ...module, options }] : [];
  });
}

interface Preparation {
  /** The release that answers now. */
  readonly current?: OpenRelease;
  /** Whether this goes back to an earlier release, which may hide what is newer. */
  readonly rollback?: boolean;
  /** The names of the settings that the operator sets with this release. */
  readonly given?: readonly string[] | null;
}

/** Checks a release against the stored data and the live one, applies its additive changes and saves it. */
export async function prepare(
  env: Bindings,
  config: RuntimeConfig,
  { current, rollback = false, given = null }: Preparation = {},
) {
  if (current) await checkDropped(env.DB, config);
  const { id, definition } = await releaseId(config);
  // A new site answers with an empty release, which has nothing to settle.
  const live = current && (await markRan(env.DB, current.id)) ? current : undefined;
  // An abandoned release can have left rules that the live one does not have.
  if (live) await settleNow(env, live);
  const { hides, kept, again } = isLocal(env)
    ? { hides: true, kept: [], again: false }
    : await mayHide(env.DB, { release: id, live: live?.id, rollback });
  const shown = kept.map((saved) => decodeConfig(saved));
  const release = await build(env, id, config, {});
  const dropped = droppedBy(config, live);
  const checked = dropped.length
    ? await build(env, id, { ...config, modules: [...(config.modules ?? []), ...dropped] }, {})
    : release;
  const change = checked.prepare({
    hides,
    live: (module) => live && optionsOf(live.config, module),
    shown: (module) =>
      shown.map((earlier) => optionsOf(earlier, module)).filter((options) => options !== undefined),
    given,
  });
  // Another initializer can install the same table after this one looked.
  await Effect.runPromise(
    Effect.retry(change, { times: 1, while: (error) => !isInvalidRelease(error) }),
  );
  // From here the minute check would remove what this release has added.
  if (live) await markSettled(env.DB, live.id);
  await env.DB.prepare(`INSERT INTO runtime_releases (id,config,again) VALUES (?,?,?)
    ON CONFLICT (id) DO UPDATE SET config=excluded.config, again=excluded.again, settled=0`)
    .bind(id, definition, Number(again))
    .run();
  return { id, config, env, release };
}

/**
 * The release staff and background work belong to. There is none while a deployment
 * that changes the release is waiting to be confirmed.
 */
export async function liveRelease(env: Bindings): Promise<OpenRelease | undefined> {
  if (!env.STAFF_ORIGIN) return open(env);
  let current = await currentDeployment(env.DB);
  if (current?.status === "pending") {
    const active = await currentDeployment(env.DB, true);
    if (active?.release !== current.release) return;
    current = active;
  }
  return open(env, { id: current?.release, switched: current?.number });
}

/** The release of the newest deployment, also while that waits to be confirmed. */
export async function newestRelease(env: Bindings) {
  const newest = await currentDeployment(env.DB);
  return open(env, { id: newest?.release, switched: newest?.number });
}

const transition = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      deployment: Schema.Int.check(Schema.isGreaterThan(0)),
      version: Schema.NonEmptyString,
      revision: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
    }),
  ),
  { onExcessProperty: "error" },
);

/** Switches releases in step with the Site Worker, so both change together. */
export async function switchRelease(env: Bindings, action: string, body: string) {
  if (!env.STAFF_ORIGIN) return new Response(null, { status: 404 });
  const input = transition(body);
  if (input._tag === "None") return new Response("Invalid release", { status: 400 });
  const { deployment, version, revision } = input.value;
  const db = env.DB;
  let write: D1PreparedStatement;
  if (action === "begin") {
    write = db
      .prepare(`INSERT INTO runtime_deployments
      SELECT ?1,?2,?3,'pending'
      WHERE EXISTS (SELECT 1 FROM runtime_releases WHERE id=?3)
        AND NOT EXISTS (SELECT 1 FROM runtime_deployments WHERE
          (status='pending' AND version<>?1) OR (status='active' AND number>=?2))
      ON CONFLICT(version) DO UPDATE SET status='pending'
        WHERE status='pending' AND release=excluded.release AND number=excluded.number`)
      .bind(version, deployment, revision);
  } else if (action === "cancel") {
    // A delayed begin must not close staff access again after an unsent activation is cleared.
    write = db
      .prepare(`INSERT INTO runtime_deployments VALUES (?,?,?,'cancelled')
      ON CONFLICT(version) DO UPDATE SET status='cancelled'
      WHERE status<>'active' AND release=excluded.release AND number=excluded.number`)
      .bind(version, deployment, revision);
  } else if (action === "confirm") {
    write = db
      .prepare(`UPDATE runtime_deployments SET status='active'
      WHERE version=?1 AND number=?2 AND release=?3 AND status<>'cancelled'
        AND NOT EXISTS (SELECT 1 FROM runtime_deployments WHERE number>?2 AND status<>'cancelled')`)
      .bind(version, deployment, revision);
  } else return new Response(null, { status: 404 });
  if (!(await write.run()).meta.changes) return new Response("Release changed", { status: 409 });
  return new Response(revision);
}

export function siteCaller(call: CallSite | undefined, label?: string) {
  if (!call) return null;
  return (handler: string, input: Json) => call({ handler, input, release: label });
}
