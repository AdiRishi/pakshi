import { Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { ImportedEntry, ImportInput } from "../contract/importing.ts";
import type { Change } from "../contract/index.ts";
import { refuseIf } from "../refusals.ts";
import type { Collection } from "../schema/layout.ts";
import { write } from "../writing/write.ts";
import { findImported, rememberImported } from "./standing.ts";

/** One row of a spreadsheet. `isThere` says that an earlier import made it. */
const changeFor = (
  { name }: Collection,
  { id, languages: [row] }: ImportedEntry,
  isThere: boolean,
): Change => {
  const target = { collection: name, mine: false, id, values: row?.values ?? {} };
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
  yield* write({ changes }, [yield* rememberImported(collection, saved)]);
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
