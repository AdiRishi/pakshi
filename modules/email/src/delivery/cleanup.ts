import { minute } from "@repo/definition/time";
import { Bucket, Database, isOneOf, letOthersIn, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { folder } from "./archive.ts";

const batch = 500;
const readKeys = rowsOf(Schema.Struct({ key: Schema.String }));
const readScan = rowsOf(Schema.Struct({ cursor: Schema.NullOr(Schema.String) }));

/** For a delivery `d`. Staff can retry a failure for 30 days, but never one with a lost reply. */
export const canStillRun = (sql: Database["Service"]["sql"]) =>
  sql`(EXISTS (SELECT 1 FROM pakshi_jobs WHERE id = d.job)
    OR EXISTS (SELECT 1 FROM pakshi_jobs_failed WHERE id = d.job AND can_run_again = 1))`;

/** A timed-out put can finish after deletion. A rewind can lose the deletion record itself. */
const findOrphans = Effect.gen(function* () {
  const bucket = yield* Bucket;
  const { sql } = yield* Database;
  const [scan] = yield* readScan(sql`SELECT cursor FROM email_scan`);
  const cursor = scan?.cursor;
  const page = yield* Effect.promise(() =>
    bucket.list({ prefix: folder, limit: batch, ...(cursor && { cursor }) }),
  );
  const keys = JSON.stringify(page.objects.map(({ key }) => key));
  yield* sql`INSERT OR IGNORE INTO email_discard
    SELECT value FROM json_each(${keys}) WHERE NOT EXISTS (SELECT 1 FROM email_copies WHERE key = value)`;
  yield* sql`INSERT OR REPLACE INTO email_scan VALUES (1, ${page.truncated ? page.cursor : null})`;
});

export const cleanCopies = Effect.fnUntraced(function* (now: number) {
  const { sql } = yield* Database;
  const bucket = yield* Bucket;
  const abandoned = sql`UPDATE email_copies SET state = 'failed', key = NULL WHERE (delivery, attempt) IN (
    SELECT delivery, attempt FROM email_copies WHERE state = 'writing'
    AND captured_at <= ${now - minute} LIMIT ${batch}) RETURNING delivery`;
  const expired = sql`DELETE FROM email_copies WHERE (delivery, attempt) IN (
    SELECT delivery, attempt FROM email_copies WHERE expires_at <= ${now}
    ORDER BY expires_at LIMIT ${batch}) RETURNING delivery`;
  const recipients = sql`DELETE FROM email_recipients WHERE delivery IN (
    SELECT r.delivery FROM email_recipients r WHERE NOT EXISTS (
      SELECT 1 FROM email_copies c WHERE c.delivery = r.delivery)
      AND NOT EXISTS (SELECT 1 FROM email_deliveries d
        WHERE d.id = r.delivery AND ${canStillRun(sql)}) LIMIT ${batch}) RETURNING delivery`;
  const sources = sql`DELETE FROM email_sources WHERE delivery IN (
    SELECT s.delivery FROM email_sources s WHERE NOT EXISTS (
      SELECT 1 FROM email_deliveries d WHERE d.id = s.delivery)
      AND NOT EXISTS (SELECT 1 FROM email_recipients r WHERE r.delivery = s.delivery) LIMIT ${batch})
    RETURNING delivery`;
  for (const remove of [abandoned, expired, recipients, sources]) {
    while ((yield* remove).length === batch) yield* letOthersIn;
  }
  yield* Effect.ignoreCause(findOrphans);
  for (;;) {
    const pending = yield* readKeys(sql`SELECT key FROM email_discard LIMIT ${batch}`);
    if (!pending.length) return;
    const keys = pending.map(({ key }) => key);
    yield* Effect.promise(() => bucket.delete(keys));
    yield* sql`DELETE FROM email_discard WHERE ${isOneOf(sql, "key", keys)}`;
    if (keys.length < batch) return;
    yield* letOthersIn;
  }
});
