import { makeContent } from "@pakshi/content-runtime";
import { makeCustomers } from "@pakshi/customers-runtime";
import {
  ReleaseSchema,
  collectionRemoval,
  releaseRevision,
  withRelease,
  type RuntimeConfig,
} from "@repo/module-plan";
import { makeRecords } from "@repo/records";
import { prepareCollectionChanges } from "@repo/schema-plan";
import {
  discountHooks,
  siteJobs,
  type JobRelease,
  type InvokeJob,
  type InvokeDiscount,
} from "@repo/site-callbacks";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import type { AuthBindings } from "./auth.ts";
import { handleBackfill } from "./backfill.ts";

export interface ReleaseBindings extends AuthBindings {
  readonly BACKFILL_LOADER?: WorkerLoader;
  readonly RUN_ID: string;
  readonly SITE?:
    | (NonNullable<AuthBindings["SITE"]> & {
        job: InvokeJob;
        discount: InvokeDiscount;
      })
    | undefined;
}

export const incompatibleSchema = Schema.is(
  Schema.TaggedStruct("IncompatibleSchema", { message: Schema.String }),
);

export function privateRecords({
  DB,
  CONFIG,
  SITE_ORIGIN: origin,
  SITE_AUTH_SECRET: secret,
}: AuthBindings) {
  if (!CONFIG.data || !origin || !secret) return;
  return makeRecords(DB, CONFIG.data, { origin, secret });
}

export function local(env: AuthBindings) {
  return env.STAFF_PROJECT === "local" && !env.STAFF_ORIGIN;
}

export function runtimeJobs(env: ReleaseBindings, release?: JobRelease, invoke?: InvokeJob) {
  const { RUN_ID, SITE } = env;
  const records = env.CONFIG.callbacks?.some(({ kind }) => kind === "checkout.paid")
    ? privateRecords(env)
    : undefined;
  return siteJobs({
    db: env.DB,
    environmentId: local(env) ? "local" : RUN_ID,
    revision: release ? String(release.deployment) : RUN_ID,
    preview: release?.preview ?? false,
    callbacks: env.CONFIG.callbacks,
    createForCustomer:
      records &&
      (async (customerId, collection, key, values) => {
        const owner = await Effect.runPromise(makeCustomers(env.DB).userId(customerId));
        if (!owner) return { status: "forbidden" };
        return records.create(owner, collection, key, values, "ifAbsent");
      }),
    invoke: env.STAFF_PROJECT ? SITE && ((input) => SITE.job(input)) : invoke,
  });
}

export async function runtimeDiscounts(
  env: ReleaseBindings,
  props: { readonly schema?: string | undefined; readonly release?: string },
  managed?: InvokeDiscount,
) {
  const { CONFIG, SITE } = await projectRelease(env, props.schema);
  if (!env.STAFF_PROJECT) return discountHooks(CONFIG.callbacks, managed);
  const invoke: InvokeDiscount | undefined =
    SITE && (local(env) || props.release) ? (input) => SITE.discount(input) : undefined;
  return discountHooks(CONFIG.callbacks, invoke, props.release);
}

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(ReleaseSchema), {
  onExcessProperty: "error",
});

export async function planInstallation(
  env: AuthBindings,
  records: ReturnType<typeof makeRecords> | undefined,
  content: ReturnType<typeof makeContent> | undefined,
) {
  const plans = [records?.plan, content?.plan].filter((plan) => plan !== undefined);
  if (!plans.length && local(env)) return;
  const revision = !local(env) && (await releaseRevision(env.CONFIG));
  if (revision) {
    const db = env.DB;
    plans.push(async () => [
      db.prepare(`CREATE TABLE IF NOT EXISTS collection_revisions (
        id TEXT PRIMARY KEY, definition TEXT NOT NULL
      ) STRICT`),
      db.prepare(`CREATE TABLE IF NOT EXISTS collection_release (
        version TEXT PRIMARY KEY, deployment INTEGER NOT NULL,
        revision TEXT NOT NULL, status TEXT NOT NULL
      ) STRICT`),
      db
        .prepare("INSERT OR IGNORE INTO collection_revisions (id,definition) VALUES (?,?)")
        .bind(revision.id, revision.definition),
    ]);
  }
  return { commit: await prepareCollectionChanges(env.DB, ...plans), revision };
}

async function prepareRelease(env: AuthBindings, request: Request) {
  let config: RuntimeConfig;
  try {
    config = withRelease(env.CONFIG, decode(await request.text()));
  } catch {
    return new Response("Invalid release definitions for this installation.", { status: 400 });
  }
  if (config.callbacks?.length && env.STAFF_PROJECT && !env.SITE)
    return new Response("Upgrade the Runtime to connect the Site Worker.", { status: 400 });
  const current = await activeRelease(env, request.headers.get("X-Pakshi-Schema") ?? undefined);
  if (!current) return new Response("A release is in progress.", { status: 409 });
  const removed = collectionRemoval(current.env.CONFIG, config);
  if (removed || new URL(request.url).searchParams.get("existing") === "1") {
    const revision = await releaseRevision(config);
    const existing = await env.DB.prepare("SELECT 1 FROM collection_revisions WHERE id=?")
      .bind(revision.id)
      .first();
    if (existing) return new Response(revision.id);
    // Cloudflare can reorder object keys in the original CONFIG binding.
    if (!Equal.equals(config, env.CONFIG))
      return new Response(removed ?? "Unknown release definitions.", { status: 409 });
  }
  const next = { ...env, CONFIG: config };
  const records = privateRecords(next);
  const content = config.content && makeContent(env.DB, config.content);
  try {
    const plan = await planInstallation(next, records, content);
    if (!plan?.revision) return new Response(null, { status: 404 });
    await plan.commit();
    return new Response(plan.revision.id);
  } catch (error) {
    if (incompatibleSchema(error)) return new Response(error.message, { status: 400 });
    throw error;
  }
}

export async function projectRelease<T extends AuthBindings>(env: T, id?: string): Promise<T> {
  if (!id) return env;
  const definition = await env.DB.prepare("SELECT definition FROM collection_revisions WHERE id=?")
    .bind(id)
    .first<string>("definition");
  if (!definition) throw new Error("This release has not been prepared.");
  return { ...env, CONFIG: withRelease(env.CONFIG, decode(definition)) };
}

export function currentRelease(db: D1Database, activeOnly = false) {
  return db
    .prepare(`SELECT revision,status,deployment FROM collection_release
    WHERE ${activeOnly ? "status='active'" : "status<>'cancelled'"} ORDER BY deployment DESC LIMIT 1`)
    .first<{
      revision: string;
      status: "active" | "pending";
      deployment: number;
    }>();
}

const transition = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      deployment: Schema.Int.check(Schema.isGreaterThan(0)),
      version: Schema.NonEmptyString,
      revision: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u))),
    }),
  ),
  { onExcessProperty: "error" },
);

export async function handleSchema(env: ReleaseBindings, request: Request) {
  const { pathname } = new URL(request.url);
  if (pathname === "/schema/prepare") return prepareRelease(env, request);
  if (pathname === "/schema/backfill") {
    if (!env.STAFF_PROJECT || !env.CONFIG.content || !env.BACKFILL_LOADER)
      return new Response(null, { status: 404 });
    return handleBackfill(request, env.DB, env.CONFIG.content, env.BACKFILL_LOADER);
  }
  if (!env.STAFF_PROJECT || !env.STAFF_ORIGIN) return new Response(null, { status: 404 });
  const input = transition(await request.text());
  if (input._tag === "None") return new Response("Invalid release", { status: 400 });
  const { deployment, version, revision = "" } = input.value;
  if (!revision && !env.WORKFLOW_ENVIRONMENT)
    return new Response("Missing revision", { status: 400 });
  const db = env.DB;
  let write: D1PreparedStatement;
  if (pathname === "/schema/begin") {
    const prepared = revision ? "EXISTS (SELECT 1 FROM collection_revisions WHERE id=?3)" : "1";
    write = db
      .prepare(`INSERT INTO collection_release
      SELECT ?1,?2,?3,'pending'
      WHERE ${prepared} AND NOT EXISTS (SELECT 1 FROM collection_release WHERE
          (status='pending' AND version<>?1) OR (status='active' AND deployment>=?2))
      ON CONFLICT(version) DO UPDATE SET status='pending'
        WHERE status='pending' AND revision=excluded.revision AND deployment=excluded.deployment`)
      .bind(version, deployment, revision);
  } else if (pathname === "/schema/cancel") {
    // A delayed begin must not close staff access again after an unsent activation is cleared.
    write = db
      .prepare(`INSERT INTO collection_release VALUES (?,?,?,'cancelled')
      ON CONFLICT(version) DO UPDATE SET status='cancelled'
      WHERE status<>'active' AND revision=excluded.revision AND deployment=excluded.deployment`)
      .bind(version, deployment, revision);
  } else if (pathname === "/schema/confirm") {
    const latest = `version=? AND deployment=? AND revision=? AND status<>'cancelled'
      AND NOT EXISTS (SELECT 1 FROM collection_release WHERE deployment>? AND status<>'cancelled')`;
    const values = [version, deployment, revision, deployment];
    const pending = await db
      .prepare(`SELECT 1 FROM collection_release WHERE ${latest}`)
      .bind(...values)
      .first();
    if (!pending) return new Response("Release changed", { status: 409 });
    // Paid events wait for a pending release, so its handlers must be registered before it ends.
    const next = await projectRelease(env, revision);
    await Effect.runPromise(
      runtimeJobs(next, { deployment, preview: false }).configure(deployment),
    );
    write = db
      .prepare(`UPDATE collection_release SET status='active' WHERE ${latest}`)
      .bind(...values);
  } else return new Response(null, { status: 404 });
  if (!(await write.run()).meta.changes) return new Response("Release changed", { status: 409 });
  return new Response(revision || version);
}

export async function activeRelease<T extends AuthBindings>(
  env: T,
  managedRevision?: string,
  managedJobs?: JobRelease,
): Promise<{ env: T; release?: JobRelease | undefined } | undefined> {
  if (!env.STAFF_PROJECT)
    return {
      env: await projectRelease(env, managedRevision),
      release: managedRevision ? managedJobs : undefined,
    };
  if (!env.STAFF_ORIGIN) return { env };
  let current;
  try {
    current = await currentRelease(env.DB);
  } catch (error) {
    if (!(error instanceof Error && error.message.includes("no such table: collection_release")))
      throw error;
    // A standalone Runtime can receive requests before its first upgrade finishes initialization.
    const installed = await env.DB.prepare(
      "SELECT 1 FROM sqlite_schema WHERE name IN ('collection_release','collection_revisions')",
    ).first();
    if (!installed) return { env };
    current = await currentRelease(env.DB);
  }
  if (current?.status === "pending") {
    const previous = await currentRelease(env.DB, true);
    if ((previous?.revision ?? "") !== current.revision) return;
    current = previous;
  }
  if (!current) return { env };
  return {
    env: await projectRelease(env, current.revision),
    release: { deployment: current.deployment, preview: false },
  };
}
