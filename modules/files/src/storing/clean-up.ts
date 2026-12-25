import { call } from "@repo/module/contract";
import { Database } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { dropUpload } from "../uploads/finish.ts";
import { Storage } from "./storage.ts";

export const cleanUpJob = call("files.clean_up", { input: {}, output: Schema.Void });

const keepUnused = 86_400_000;
/** R2 forgets the parts of an upload by itself after seven days. */
const keepUploads = 6 * 86_400_000;
/** The bucket deletes 1000 objects at a time, and an image is several. */
const atATime = 100;

/**
 * Deletes what nothing has used for a day. It is safe while records are being saved: a file goes
 * from the database first, and from then on no record can name it.
 */
export const cleanUp = Effect.gen(function* () {
  const { sql, batch } = yield* Database;
  const storage = yield* Storage;
  const now = yield* Clock.currentTimeMillis;
  const used = sql`EXISTS (SELECT 1 FROM files_used WHERE file_id = files.id)`;
  yield* batch([
    sql`UPDATE files SET unused_since = NULL WHERE unused_since IS NOT NULL AND ${used}`,
    sql`UPDATE files SET unused_since = ${now} WHERE unused_since IS NULL AND NOT ${used}`,
    sql`INSERT INTO files_deleted SELECT id FROM files WHERE unused_since <= ${now - keepUnused}`,
    sql`DELETE FROM files WHERE id IN (SELECT id FROM files_deleted)`,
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
