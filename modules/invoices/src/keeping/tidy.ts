import { keepObjects } from "@repo/definition/hosting";
import { Database, Jobs, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { catchUp } from "../issuing/catch-up.ts";
import { keepJob } from "../jobs.ts";
import { forgetDownloads } from "../reading/download.ts";
import { today } from "../today.ts";
import { inBucket } from "./bucket.ts";
import { fileOf, revisions } from "./files.ts";
import { findStored } from "./keep.ts";

const hour = 3_600_000;
const atOnce = 50;
const readExpired = rowsOf(Schema.Struct({ key: Schema.String }));

/** Documents whose job got lost, or whose PDF nobody could make for hours. */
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

/** The law asks for a document until a day. After that it is only somebody's name and address. */
const forgetOld = Effect.gen(function* () {
  const { sql } = yield* Database;
  const day = yield* today;
  const old = yield* findStored(sql`id IN (SELECT id FROM invoices_documents
    WHERE keep_until <= ${day} ORDER BY keep_until LIMIT ${atOnce})`);
  const now = yield* Clock.currentTimeMillis;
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
