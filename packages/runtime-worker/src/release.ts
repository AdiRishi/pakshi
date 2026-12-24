import type { EnqueuePaid } from "@pakshi/payments-runtime";
import type { RuntimeModule } from "@pakshi/runtime";
import { contentRemoval, releaseId, RuntimeConfig } from "@repo/module-plan";
import type { Json } from "@repo/protocol";
import { openRelease, type JobQueue, type Release } from "@repo/runtime-context";
import type { CallSite } from "@repo/site-callbacks/types";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { announcePaid, builtinModules, type BuiltinBindings } from "./builtin.ts";
import { currentDeployment, initializeReleases } from "./deployments.ts";
import { workflowModules, type WorkflowBindings } from "./workflows.ts";

export interface Bindings extends BuiltinBindings, WorkflowBindings {
  readonly CONFIG: RuntimeConfig;
  readonly FILES: R2Bucket;
  readonly JOBS: JobQueue;
  readonly LIMITER: RateLimit;
  readonly RUN_ID: string;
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
}

export interface OpenRelease {
  readonly config: RuntimeConfig;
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

export function isLocal(env: Bindings) {
  return env.STAFF_PROJECT === "local" && !env.STAFF_ORIGIN;
}

export const decodeConfig = Schema.decodeUnknownSync(Schema.fromJsonString(RuntimeConfig), {
  onExcessProperty: "error",
});

async function readConfig(env: Bindings, id: string | undefined) {
  if (!id) return env.CONFIG;
  const saved = await env.DB.prepare("SELECT config FROM runtime_releases WHERE id=?")
    .bind(id)
    .first<string>("config");
  if (!saved) throw new Error("This release has not been prepared.");
  return decodeConfig(saved);
}

function build(env: Bindings, config: RuntimeConfig, { label, deployment }: Selection) {
  const modules = (config.modules ?? []).map(({ id: name, options }) => {
    const module = installed.get(name);
    if (!module) throw new MissingModule(name);
    return { module, options };
  });
  return Effect.runPromise(
    openRelease({
      db: env.DB,
      queue: env.JOBS,
      files: env.FILES,
      limiter: env.LIMITER,
      secrets: moduleSecrets(env),
      environment: {
        id: env.RUN_ID,
        siteOrigin: env.SITE_ORIGIN ?? "",
        mode: env.MODE === "simulated" ? "simulated" : "live",
        preview: env.PREVIEW === true,
        release: label ?? null,
      },
      site: config.site ?? { handlers: [], schedules: [] },
      modules: [
        ...builtinModules(
          env,
          config,
          // On a managed host only the drain is told which release is live.
          (after) =>
            announcer(
              env,
              async () => (env.STAFF_PROJECT ? liveRelease(env) : undefined),
              (work) => after(Effect.asVoid(Effect.promise(() => work))),
            ),
          config.site?.handlers ?? [],
        ),
        ...workflowModules(env, deployment),
        ...modules,
      ],
    }),
  );
}

/** Tells the site about a sale through the live release. Without one, the next drain tries again. */
export function announcer(
  env: Bindings,
  live: () => Promise<OpenRelease | undefined>,
  waitUntil: (work: Promise<unknown>) => void,
): EnqueuePaid {
  return Effect.fnUntraced(function* (event) {
    const current = yield* Effect.promise(live);
    if (!current) return yield* Effect.fail("No live release can announce this sale yet.");
    yield* current.release
      .within("payments", announcePaid(env)(event), { waitUntil, callSite: null })
      .pipe(Effect.mapError(({ message }) => message));
  });
}

class MissingModule extends Error {
  readonly _tag = "InvalidRelease";

  constructor(id: string) {
    super(`This Runtime does not include the ${id} module. Upgrade the Runtime to install it.`);
  }
}

/** A release never changes, so an isolate builds each one once. */
const opened = new WeakMap<Bindings, Map<string, OpenRelease>>();

export async function open(env: Bindings, selection: Selection = {}): Promise<OpenRelease> {
  const { id, label, deployment } = selection;
  const key = JSON.stringify([id, label, deployment]);
  const known = opened.get(env)?.get(key);
  if (known) return known;
  // Only a finished build is kept. Another request may not wait for this one's I/O.
  const config = await readConfig(env, selection.id);
  const release = await build(env, config, selection);
  const entry = { config, release };
  const releases = opened.get(env) ?? new Map<string, OpenRelease>();
  opened.set(env, releases.set(key, entry));
  return entry;
}

/** Explains why a release cannot go live. Any other failure is unexpected. */
export const isInvalidRelease = Schema.is(
  Schema.Struct({
    _tag: Schema.Literals(["InvalidRelease", "IncompatibleSchema"]),
    message: Schema.String,
  }),
);

/** Checks a release against the stored data, applies its additive changes and saves it. */
export async function prepare(env: Bindings, config: RuntimeConfig, current?: RuntimeConfig) {
  await initializeReleases(env.DB);
  const { id, definition } = await releaseId(config);
  const known = await env.DB.prepare("SELECT 1 FROM runtime_releases WHERE id=?").bind(id).first();
  const hides = known !== null || isLocal(env);
  if (!hides && current) {
    const removed = contentRemoval(current, config);
    if (removed) throw Object.assign(new Error(removed), { _tag: "InvalidRelease" });
  }
  const release = await build(env, config, {});
  const change = release.prepare({ hides });
  // Another initializer can install the same table after this one looked.
  await Effect.runPromise(
    Effect.retry(change, { times: 1, while: (error) => !isInvalidRelease(error) }),
  );
  await env.DB.prepare("INSERT OR IGNORE INTO runtime_releases (id,config) VALUES (?,?)")
    .bind(id, definition)
    .run();
  return { id, release };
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
  return open(env, { id: current?.release });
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
  if (!env.STAFF_PROJECT || !env.STAFF_ORIGIN) return new Response(null, { status: 404 });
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
