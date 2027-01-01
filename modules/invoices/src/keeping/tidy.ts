import { keepObjects } from "@repo/definition/hosting";
import { dayOf, hour } from "@repo/definition/time";
import { Database, Jobs, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { catchUp } from "../issuing/catch-up.ts";
import { keepJob } from "../jobs.ts";
import { forgetDownloads } from "../reading/download.ts";
import { inBucket } from "./bucket.ts";
import { fileOf, revisions } from "./files.ts";
import { findStored } from "./keep.ts";

const atOnce = 50;
const readExpired = rowsOf(Schema.Struct({ key: Schema.String }));

// A lost job or a printer outage can leave an issued document without its archive or PDF.
const keepWhatIsLeft = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { save } = yield* Jobs;
  const before = (yield* Clock.currentTimeMillis) - hour;
  const left = yield* findStored(sql`id IN (SELECT id FROM invoices_documents
    WHERE (copy_bytes IS NULL OR (pdf_bytes IS NULL AND (fiscal IS NULL OR fiscal ->> 'status' = 'accepted')))
      AND issued_at < ${before} ORDER BY issued_at LIMIT ${atOnce})`);
  for (const { id, content } of left)
    yield* yield* save(keepJob, { id, number: content.document.number }, { key: id });
});

const readCandidates = rowsOf(
  Schema.Struct({ id: Schema.String, keep_until: Schema.String, zone: Schema.String }),
);

// Issuers can share a retention date but reach it hours apart. Skip past those still keeping theirs.
const expiredAt = Effect.fnUntraced(function* (now: number) {
  const { sql } = yield* Database;
  const latest = dayOf(now, "+23:59");
  const ids: string[] = [];
  let after = { keep_until: "", id: "" };
  while (ids.length < atOnce) {
    const rows =
      yield* readCandidates(sql`SELECT id, keep_until, content ->> '$.issuer.timeZone' AS zone
      FROM invoices_documents WHERE keep_until <= ${latest}
      AND (keep_until, id) > (${after.keep_until}, ${after.id})
      ORDER BY keep_until, id LIMIT ${atOnce}`);
    for (const row of rows) {
      if (row.keep_until <= dayOf(now, row.zone)) ids.push(row.id);
      if (ids.length === atOnce) break;
      after = row;
    }
    if (rows.length < atOnce) break;
  }
  return ids.length ? yield* findStored(sql`${sql.in("id", ids)}`) : [];
});

// Expired documents still contain buyers' names and addresses.
const forgetOld = Effect.gen(function* () {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const old = yield* expiredAt(now);
  if (old.length) {
    const keys = old.flatMap(({ content }) => [
      ...revisions.map((revision) => fileOf(content, `${revision}.json`)),
      fileOf(content, "pdf"),
    ]);
    yield* (yield* Database).batch([
      sql`INSERT OR IGNORE INTO invoices_expired SELECT value,${now + keepObjects} FROM json_each(${JSON.stringify(keys)})`,
      sql`DELETE FROM invoices_documents WHERE ${sql.in(
        "id",
        old.map(({ id }) => id),
      )}`,
    ]);
  }
  const due = yield* readExpired(
    sql`SELECT key FROM invoices_expired WHERE remove_at<=${now} LIMIT ${(revisions.length + 1) * atOnce}`,
  );
  if (!due.length) return;
  const keys = due.map((row) => row.key);
  yield* inBucket((bucket) => bucket.delete(keys));
  yield* sql`DELETE FROM invoices_expired WHERE ${sql.in("key", keys)}`;
});

export const tidy = Effect.gen(function* () {
  yield* catchUp;
  yield* keepWhatIsLeft;
  yield* forgetOld;
  yield* forgetDownloads;
});
