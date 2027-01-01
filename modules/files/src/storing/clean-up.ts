import { keepObjects } from "@repo/definition/hosting";
import { day, hour } from "@repo/definition/time";
import { job } from "@repo/module/contract";
import { Database, isOneOf, Jobs, rowsOf, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { keepUploads } from "../uploads/find.ts";
import { dropUpload } from "../uploads/finish.ts";
import { forgetFiles, isUnused } from "./forget.ts";
import { Storage } from "./storage.ts";

export const cleanUpJob = job("files.clean_up", {});

/** Nothing has named it for so long, such as an upload of a form that nobody sent. */
export const keepUnused = day;
/** As long as records and entries that somebody deleted. */
export const keepFormer = 30 * day;
/** The bucket deletes 1000 objects at a time, and an image is several. */
const atATime = 100;

/** The nightly cleanup can run after the restore deadline shown to staff. */
export const restorable = (sql: Database["Service"]["sql"]) =>
  Effect.map(Clock.currentTimeMillis, (now) => sql`replaced_at > ${now - keepFormer}`);

const readUploads = rowsOf(Schema.Struct({ id: Schema.String, r2_upload: Schema.String }));
const readDeleted = rowsOf(Schema.Struct({ id: Schema.String }));

/** A file goes from the database first, and from then on no record can name it. */
const forgetOld = Effect.fnUntraced(function* (now: number) {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM files_upload_receipts WHERE expires_at <= ${now}`;
  const unused = sql`NOT in_library AND ${isUnused(sql)}`;
  const old = sql`replaced_at <= ${now - keepFormer}`;
  yield* sql`UPDATE files SET unused_since = NULL
    WHERE unused_since IS NOT NULL AND NOT (${unused})`;
  yield* sql`UPDATE files SET unused_since = ${now} WHERE unused_since IS NULL AND ${unused}`;
  yield* Effect.all(forgetFiles(sql, sql`unused_since <= ${now - keepUnused}`, now + keepObjects));
  yield* sql`INSERT INTO files_deleted SELECT object,${now + keepObjects} FROM files_former WHERE ${old}`;
  yield* sql`DELETE FROM files_former WHERE ${old}`;
});

/**
 * Deletes what nothing has used for a day, except for the library, and what a file was before
 * somebody replaced it a month ago.
 */
export const cleanUp = Effect.gen(function* () {
  const { sql } = yield* Database;
  const storage = yield* Storage;
  const now = yield* Clock.currentTimeMillis;
  yield* transaction(forgetOld(now));
  const left = yield* readUploads(sql`SELECT id, r2_upload FROM files_uploads
    WHERE state = 'aborting' OR (state = 'opening' AND started_at <= ${now - hour})
      OR started_at <= ${now - keepUploads} LIMIT ${atATime}`);
  yield* Effect.forEach(left, ({ id, r2_upload }) => dropUpload(id, r2_upload), { discard: true });
  if (left.length === atATime) {
    const next = yield* (yield* Jobs).save(cleanUpJob, {}, { key: "soon" });
    yield* next;
  }
  for (;;) {
    const rows = yield* readDeleted(
      sql`SELECT id FROM files_deleted WHERE remove_at<=${now} LIMIT ${atATime}`,
    );
    if (!rows.length) return;
    const ids = rows.map(({ id }) => id);
    yield* storage.remove(ids);
    yield* sql`DELETE FROM files_deleted WHERE ${isOneOf(sql, "id", ids)}`;
  }
});
