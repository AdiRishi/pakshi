import { keepObjects } from "@repo/definition/hosting";
import { dayOf, hour } from "@repo/definition/time";
import { Database, isOneOf, Jobs, letOthersIn, rowsOf } from "@repo/module/runtime";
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

const Candidate = Schema.Struct({
  id: Schema.String,
  issuedAt: Schema.Int,
  keep_until: Schema.String,
  zone: Schema.String,
});
const readCandidates = rowsOf(Candidate);

// Issuers can share a retention date but reach it hours apart. Skip past those still keeping theirs.
const expiredAt = Effect.fnUntraced(function* (now: number) {
  const { sql } = yield* Database;
  const latest = dayOf(now, "+23:59");
  const old: (typeof Candidate.Type)[] = [];
  let after = { keep_until: "", id: "" };
  while (old.length < atOnce) {
    const rows = yield* readCandidates(sql`SELECT id, issued_at AS issuedAt, keep_until,
        content ->> '$.issuer.timeZone' AS zone
      FROM invoices_documents WHERE keep_until <= ${latest}
      AND (keep_until, id) > (${after.keep_until}, ${after.id})
      ORDER BY keep_until, id LIMIT ${atOnce}`);
    for (const row of rows) {
      if (row.keep_until <= dayOf(now, row.zone)) old.push(row);
      if (old.length === atOnce) break;
      after = row;
    }
    if (rows.length < atOnce) break;
  }
  return old;
});

// Expired documents still contain buyers' names and addresses.
const forgetOld = Effect.gen(function* () {
  const { sql, batch } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  for (;;) {
    const old = yield* expiredAt(now);
    if (!old.length) break;
    const keys = old.flatMap((one) =>
      [...revisions.map((revision) => `${revision}.json`), "pdf"].map((end) => fileOf(one, end)),
    );
    yield* batch([
      sql`INSERT OR IGNORE INTO invoices_expired SELECT value,${now + keepObjects} FROM json_each(${JSON.stringify(keys)})`,
      sql`DELETE FROM invoices_documents WHERE ${isOneOf(
        sql,
        "id",
        old.map(({ id }) => id),
      )}`,
    ]);
    yield* letOthersIn;
  }
  for (;;) {
    const due = yield* readExpired(
      sql`SELECT key FROM invoices_expired WHERE remove_at<=${now} LIMIT ${(revisions.length + 1) * atOnce}`,
    );
    if (!due.length) return;
    const keys = due.map((row) => row.key);
    yield* inBucket((bucket) => bucket.delete(keys));
    yield* sql`DELETE FROM invoices_expired WHERE ${isOneOf(sql, "key", keys)}`;
  }
});

export const tidy = Effect.gen(function* () {
  yield* catchUp;
  yield* keepWhatIsLeft;
  yield* forgetOld;
  yield* forgetDownloads;
});
