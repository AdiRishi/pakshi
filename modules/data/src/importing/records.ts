import { Call, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { hasCheck } from "../checks/ask-site.ts";
import { findRefusedRecords } from "../checks/records.ts";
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

/** What the rule of the site says about these rows, all in one call. */
export const findRefusedRows = Effect.fnUntraced(function* (
  collection: Collection,
  entries: readonly ImportedEntry[],
) {
  if (!(yield* hasCheck(collection.name))) return [];
  const known = yield* findImported(
    collection,
    entries.map(({ id }) => id),
  );
  const [language] = (yield* Call).release.definition.languages;
  const saving = yield* Effect.forEach(entries, (entry) =>
    readChange(collection, changeFor(collection, entry, known.has(entry.id))).pipe(
      Effect.map(({ change }) => [
        { collection, change, written: entry.languages[0]?.values ?? {} },
      ]),
      // Whatever else is wrong with it has been said already.
      Effect.catchTag("Refusal", () => Effect.succeed([])),
    ),
  );
  return yield* findRefusedRecords(collection, saving.flat(), language);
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
