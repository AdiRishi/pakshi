import { Database, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import type { ImportedEntry } from "../contract/importing.ts";
import type { Change } from "../contract/index.ts";
import { refuseIf } from "../refusals.ts";
import type { Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { write } from "../writing/write.ts";

/** One row of a spreadsheet. `isThere` says that an earlier import made it. */
const changeFor = (
  { name }: Collection,
  { id, languages: [row] }: ImportedEntry,
  isThere: boolean,
): Change => {
  const target = { collection: name, mine: false, id, values: row?.values ?? {} };
  return isThere ? { ...target, change: "update", if: null } : { ...target, change: "create" };
};

export const saveRecord = Effect.fnUntraced(function* (
  collection: Collection,
  entry: ImportedEntry,
  source: string,
  isThere: boolean,
) {
  const { sql } = yield* Database;
  const remember = sql.unsafe<object>(
    `INSERT INTO pakshi_imported (collection, entry, source, saved_at)
      SELECT ?, id, ?, updated_at FROM ${identifier(collection.table)} WHERE id = ?
      ON CONFLICT DO UPDATE SET source = excluded.source, saved_at = excluded.saved_at`,
    [collection.name, source, entry.id],
  );
  yield* write({ changes: [changeFor(collection, entry, isThere)] }, [remember]);
});

const isRight = new Refusal({ code: "condition", message: "This was only a check." });

/** Saves it in a batch that is always undone, so that every rule of the database has its say. */
export const checkRecord = Effect.fnUntraced(function* (
  collection: Collection,
  entry: ImportedEntry,
  isThere: boolean,
) {
  const undo = (yield* refuseIf)(isRight, "SELECT 1");
  yield* write({ changes: [changeFor(collection, entry, isThere)] }, [undo]).pipe(
    Effect.catchTag("Refusal", (refusal) =>
      refusal.message === isRight.message ? Effect.void : Effect.fail(refusal),
    ),
  );
});
