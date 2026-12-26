import { call } from "@repo/module/contract";
import { Database } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { dropUpload } from "../uploads/finish.ts";
import { forgetFiles, isUnused } from "./forget.ts";
import { Storage } from "./storage.ts";

export const cleanUpJob = call("files.clean_up", { input: {}, output: Schema.Void });

const day = 86_400_000;
const keepUnused = day;
/** As long as records and entries that somebody deleted. */
export const keepFormer = 30 * day;
/** R2 forgets the parts of an upload by itself after seven days. */
const keepUploads = 6 * day;
/** The bucket deletes 1000 objects at a time, and an image is several. */
const atATime = 100;

/**
 * Deletes what nothing has used for a day, except for the library, and what a file was before
 * somebody replaced it a month ago. It is safe while records are being saved: a file goes from the
 * database first, and from then on no record can name it.
 */
export const cleanUp = Effect.gen(function* () {
  const { sql, batch } = yield* Database;
  const storage = yield* Storage;
  const now = yield* Clock.currentTimeMillis;
  const unused = sql`NOT in_library AND ${isUnused(sql)}`;
  const old = sql`replaced_at <= ${now - keepFormer}`;
  yield* batch([
    sql`UPDATE files SET unused_since = NULL WHERE unused_since IS NOT NULL AND NOT (${unused})`,
    sql`UPDATE files SET unused_since = ${now} WHERE unused_since IS NULL AND ${unused}`,
    ...forgetFiles(sql, sql`unused_since <= ${now - keepUnused}`),
    sql`INSERT INTO files_deleted SELECT object FROM files_former WHERE ${old}`,
    sql`DELETE FROM files_former WHERE ${old}`,
  ]);
  const left = yield* sql<{ id: string; r2_upload: string }>`SELECT id, r2_upload FROM files_uploads
    WHERE started_at <= ${now - keepUploads} LIMIT ${atATime}`;
  yield* Effect.forEach(left, ({ id, r2_upload }) => dropUpload(id, r2_upload), { discard: true });
  for (;;) {
    const rows = yield* sql<{ id: string }>`SELECT id FROM files_deleted LIMIT ${atATime}`;
    if (!rows.length) return;
    const ids = rows.map(({ id }) => id);
    yield* storage.remove(ids);
    yield* sql`DELETE FROM files_deleted
      WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
  }
});
