import { Bucket, Database, Jobs } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { catchUp } from "../issuing/catch-up.ts";
import { keepJob } from "../jobs.ts";
import { forgetDownloads } from "../reading/download.ts";
import { today } from "../today.ts";
import { fileOf } from "./files.ts";
import { findStored } from "./keep.ts";

const hour = 3_600_000;
const atOnce = 50;

/** Documents whose job got lost, or whose PDF nobody could make for hours. */
const keepWhatIsLeft = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { save } = yield* Jobs;
  const before = (yield* Clock.currentTimeMillis) - hour;
  const left = yield* findStored(sql`id IN (SELECT id FROM invoices_documents
    WHERE (copy_bytes IS NULL OR (pdf_bytes IS NULL AND registering = 0))
      AND issued_at < ${before} ORDER BY issued_at LIMIT ${atOnce})`);
  for (const { id, content } of left)
    yield* yield* save(keepJob, { id, number: content.document.number }, { key: id });
});

/** The law asks for a document until a day. After that it is only somebody's name and address. */
const forgetOld = Effect.gen(function* () {
  const { sql } = yield* Database;
  const bucket = yield* Bucket;
  const day = yield* today;
  const old = yield* findStored(sql`id IN (SELECT id FROM invoices_documents
    WHERE keep_until <= ${day} ORDER BY keep_until LIMIT ${atOnce})`);
  if (!old.length) return;
  // The bucket first. The other way round, a copy could stay that nobody knows of.
  yield* Effect.promise(() =>
    bucket.delete(old.flatMap(({ content }) => [fileOf(content, "json"), fileOf(content, "pdf")])),
  );
  yield* sql`DELETE FROM invoices_documents WHERE ${sql.in(
    "id",
    old.map(({ id }) => id),
  )}`;
});

export const tidy = Effect.gen(function* () {
  yield* catchUp;
  yield* keepWhatIsLeft;
  yield* forgetOld;
  yield* forgetDownloads;
});
