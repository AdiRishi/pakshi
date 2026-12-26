import { Call, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { findRefusedRecord } from "../checks/records.ts";
import type { ImportedEntry, ImportInput } from "../contract/importing.ts";
import type { Change } from "../contract/index.ts";
import type { Collection } from "../schema/layout.ts";
import { readChange } from "../writing/read-change.ts";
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
  const [checkIn] = (yield* Call).release.definition.languages;
  yield* write({ changes }, yield* rememberImported(collection, saved), { checkIn });
});

/** What the rule of the site says about a row. */
export const findRefusedRow = Effect.fnUntraced(function* (
  collection: Collection,
  entry: ImportedEntry,
  isThere: boolean,
) {
  const [language] = (yield* Call).release.definition.languages;
  const { change } = yield* readChange(collection, changeFor(collection, entry, isThere));
  return yield* findRefusedRecord(collection, change, language);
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
