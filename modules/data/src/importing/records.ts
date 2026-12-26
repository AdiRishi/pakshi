import { Database, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { ImportedEntry, ImportInput } from "../contract/importing.ts";
import type { Change } from "../contract/index.ts";
import type { Collection } from "../schema/layout.ts";
import { approve, type Moderated } from "../writing/moderation.ts";
import { write } from "../writing/write.ts";
import { findImported, rememberImported } from "./standing.ts";

/** One row of a spreadsheet. `isThere` says that an earlier import made it. */
const changeFor = (
  { name }: Collection,
  { id, languages: [row] }: ImportedEntry,
  isThere: boolean,
): Change => {
  const target = { collection: name, id, values: row?.values ?? {} };
  return isThere ? { ...target, change: "update", if: null } : { ...target, change: "create" };
};

export const saveRecords = Effect.fnUntraced(function* (
  collection: Collection,
  toSave: ImportInput<"import.save">["entries"],
) {
  const saved = toSave.map(({ entry: { id }, source }) => ({ id, source }));
  const known = yield* findImported(
    collection,
    saved.map(({ id }) => id),
  );
  const changes = toSave.map(({ entry }) => changeFor(collection, entry, known.has(entry.id)));
  yield* write({ changes }, yield* rememberImported(collection, saved));
});

/** Everybody can read them from now on. */
export const approveRecords = Effect.fnUntraced(function* (
  collection: Moderated,
  ids: readonly string[],
) {
  const { batch } = yield* Database;
  const which = {
    text: "m.id IN (SELECT value FROM json_each(?))",
    values: [JSON.stringify(ids)],
  };
  yield* Effect.orDie(batch(yield* approve(collection, which)));
});

const isRight = new Refusal({ code: "condition", message: "This was only a check." });

/** Saves it in a transaction that is always undone, so that every rule of the database has its say. */
export const checkRecord = Effect.fnUntraced(function* (
  collection: Collection,
  entry: ImportedEntry,
  isThere: boolean,
) {
  yield* write({ changes: [changeFor(collection, entry, isThere)] }, Effect.fail(isRight)).pipe(
    Effect.catchTag("Refusal", (refusal) =>
      refusal === isRight ? Effect.void : Effect.fail(refusal),
    ),
  );
});
