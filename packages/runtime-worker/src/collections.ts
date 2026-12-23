import { makeContent } from "@pakshi/content-runtime";
import {
  CollectionSchema,
  collectionRevision,
  withCollections,
  type RuntimeConfig,
} from "@repo/module-plan";
import { makeRecords } from "@repo/records";
import { IncompatibleSchema, initializeCollections } from "@repo/schema-plan";
import * as Schema from "effect/Schema";

import type { AuthBindings } from "./auth.ts";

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

export async function installCollections(
  env: AuthBindings,
  records: ReturnType<typeof makeRecords> | undefined,
  content: ReturnType<typeof makeContent> | undefined,
) {
  const plans = [records?.plan, content?.plan].filter((plan) => plan !== undefined);
  if (!plans.length) return;
  const revision = env.STAFF_PROJECT !== "local" && (await collectionRevision(env.CONFIG));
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
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        deployment INTEGER NOT NULL, revision TEXT NOT NULL, pending TEXT
      ) STRICT`),
      db.prepare("INSERT OR IGNORE INTO collection_release VALUES (1,0,?,NULL)").bind(revision.id),
    ]);
  }
  await initializeCollections(env.DB, ...plans);
  return revision || undefined;
}

export async function prepareCollections(env: AuthBindings, request: Request) {
  let config: RuntimeConfig;
  try {
    config = withCollections(env.CONFIG, decode(await request.text()));
  } catch {
    return new Response("Invalid collection definitions for this installation.", { status: 400 });
  }
  const next = { ...env, CONFIG: config };
  const records = privateRecords(next);
  const content = config.content && makeContent(env.DB, config.content);
  try {
    const revision = await installCollections(next, records, content);
    if (!revision) return new Response(null, { status: 404 });
    return new Response(revision.id);
  } catch (error) {
    if (error instanceof IncompatibleSchema) return new Response(error.message, { status: 400 });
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
