import { makeContent } from "@pakshi/content-runtime";
import {
  CollectionSchema,
  collectionRevision,
  withCollections,
  type RuntimeConfig,
} from "@repo/module-plan";
import { makeRecords } from "@repo/records";
import { prepareCollectionChanges } from "@repo/schema-plan";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import type { AuthBindings } from "./auth.ts";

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

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(CollectionSchema), {
  onExcessProperty: "error",
});

export async function planInstallation(
  env: AuthBindings,
  records: ReturnType<typeof makeRecords> | undefined,
  content: ReturnType<typeof makeContent> | undefined,
) {
  const plans = [records?.plan, content?.plan].filter((plan) => plan !== undefined);
  if (!plans.length) return;
  const revision =
    (env.STAFF_PROJECT !== "local" || !!env.STAFF_ORIGIN) && (await collectionRevision(env.CONFIG));
  if (revision) {
    const db = env.DB;
    plans.push(async () => [
      db.prepare(`CREATE TABLE IF NOT EXISTS collection_revisions (
        id TEXT PRIMARY KEY, definition TEXT NOT NULL
      ) STRICT`),
      db
        .prepare("INSERT OR IGNORE INTO collection_revisions (id,definition) VALUES (?,?)")
        .bind(revision.id, revision.definition),
      db.prepare(`CREATE TABLE IF NOT EXISTS collection_release (
        version TEXT PRIMARY KEY, deployment INTEGER NOT NULL,
        revision TEXT NOT NULL, status TEXT NOT NULL
      ) STRICT`),
    ]);
  }
  return { commit: await prepareCollectionChanges(env.DB, ...plans), revision };
}

async function prepareCollections(env: AuthBindings, request: Request) {
  let config: RuntimeConfig;
  try {
    config = withCollections(env.CONFIG, decode(await request.text()));
  } catch {
    return new Response("Invalid collection definitions for this installation.", { status: 400 });
  }
  if (new URL(request.url).searchParams.get("existing") === "1") {
    const revision = await collectionRevision(config);
    const existing =
      revision &&
      (await env.DB.prepare("SELECT 1 FROM collection_revisions WHERE id=?")
        .bind(revision.id)
        .first());
    if (existing) return new Response(revision.id);
    // Cloudflare can reorder object keys in the original CONFIG binding.
    if (!Equal.equals(config, env.CONFIG))
      return new Response("Unknown collection revision.", { status: 409 });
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

export async function projectCollections<T extends AuthBindings>(env: T, id?: string): Promise<T> {
  if (!id) return env;
  const definition = await env.DB.prepare("SELECT definition FROM collection_revisions WHERE id=?")
    .bind(id)
    .first<string>("definition");
  if (!definition) throw new Error("This collection revision has not been prepared.");
  return { ...env, CONFIG: withCollections(env.CONFIG, decode(definition)) };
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

export async function handleSchema(env: AuthBindings, request: Request) {
  const { pathname } = new URL(request.url);
  if (pathname === "/schema/prepare") return prepareCollections(env, request);
  if (!env.STAFF_PROJECT || !env.STAFF_ORIGIN) return new Response(null, { status: 404 });
  const input = transition(await request.text());
  if (input._tag === "None") return new Response("Invalid release", { status: 400 });
  const { deployment, version, revision } = input.value;
  const db = env.DB;
  let write: D1PreparedStatement;
  if (pathname === "/schema/begin") {
    write = db
      .prepare(`INSERT INTO collection_release
      SELECT ?,?,?,'pending'
      WHERE EXISTS (SELECT 1 FROM collection_revisions WHERE id=?)
        AND NOT EXISTS (SELECT 1 FROM collection_release WHERE
          (status='pending' AND version<>?) OR (status='active' AND deployment>=?))
      ON CONFLICT(version) DO UPDATE SET status='pending'
        WHERE status='pending' AND revision=excluded.revision AND deployment=excluded.deployment`)
      .bind(version, deployment, revision, revision, version, deployment);
  } else if (pathname === "/schema/cancel") {
    // A delayed begin must not close staff access again after an unsent activation is cleared.
    write = db
      .prepare(`INSERT INTO collection_release VALUES (?,?,?,'cancelled')
      ON CONFLICT(version) DO UPDATE SET status='cancelled'
      WHERE status<>'active' AND revision=excluded.revision AND deployment=excluded.deployment`)
      .bind(version, deployment, revision);
  } else if (pathname === "/schema/confirm") {
    write = db
      .prepare(`UPDATE collection_release SET status='active'
      WHERE version=? AND deployment=? AND revision=? AND status<>'cancelled'
      AND NOT EXISTS (SELECT 1 FROM collection_release WHERE deployment>? AND status<>'cancelled')`)
      .bind(version, deployment, revision, deployment);
  } else return new Response(null, { status: 404 });
  return (await write.run()).meta.changes
    ? new Response(revision)
    : new Response("Collection release changed", { status: 409 });
}

export async function activeCollections<T extends AuthBindings>(env: T, managedRevision?: string) {
  if (!env.CONFIG.content && !env.CONFIG.data) return env;
  if (!env.STAFF_PROJECT) return projectCollections(env, managedRevision);
  if (!env.STAFF_ORIGIN) return env;
  const read = () =>
    env.DB.prepare(`SELECT revision,status FROM collection_release
      WHERE status<>'cancelled' ORDER BY deployment DESC LIMIT 1`).first<{
      revision: string;
      status: string;
    }>();
  let current;
  try {
    current = await read();
  } catch (error) {
    if (!(error instanceof Error && error.message.includes("no such table: collection_release")))
      throw error;
    // A standalone Runtime can receive requests before its first upgrade finishes initialization.
    const installed = await env.DB.prepare(
      "SELECT 1 FROM sqlite_schema WHERE name IN ('collection_release','collection_revisions')",
    ).first();
    if (!installed) return env;
    current = await read();
  }
  if (current?.status === "pending") return;
  return projectCollections(env, current?.revision);
}
