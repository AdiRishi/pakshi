import { Call, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { hasCheck, refusalOf } from "../checks/ask-site.ts";
import { findRefusedRecord } from "../checks/records.ts";
import type { ImportedEntry, ImportInput } from "../contract/importing.ts";
import type { Collection } from "../schema/layout.ts";
import { type AskedChange, readChange } from "../writing/read-change.ts";
import { write } from "../writing/write.ts";
import { type Before, readPeople } from "./people.ts";
import { findImported, findNamed, rememberImported } from "./standing.ts";

/** One row of a spreadsheet as a change, and whom it names. */
const changeFor = Effect.fnUntraced(function* (
  collection: Collection,
  entry: ImportedEntry,
  before: Before,
) {
  const { name, definition } = collection;
  const { named, owner, values } = yield* readPeople(collection, entry, before);
  const target = { collection: name, id: entry.id };
  const change: AskedChange = before.isThere
    ? {
        ...target,
        change: "update",
        values,
        if: null,
        ...(definition.owned && owner !== undefined && { owner }),
      }
    : {
        ...target,
        change: "create",
        values: definition.owned ? { ...values, accountId: owner ?? null } : values,
      };
  return { named, change };
});

/** All of these rows as changes. It adds whom they name, so it needs a transaction. */
const changesFor = Effect.fnUntraced(function* (
  collection: Collection,
  entries: readonly ImportedEntry[],
) {
  const ids = entries.map(({ id }) => id);
  const known = yield* findImported(collection, ids);
  const named = yield* findNamed(collection, ids);
  return yield* Effect.forEach(entries, (entry) =>
    changeFor(collection, entry, { isThere: known.has(entry.id), named: named.get(entry.id) }),
  );
});

/**
 * What the rule of the site says about these rows, for each of them. The site's code can take its time,
 * so it is asked outside of a transaction, about people who may not be there yet.
 */
export const findRefusedRows = Effect.fnUntraced(function* (
  collection: Collection,
  entries: readonly ImportedEntry[],
) {
  if (!(yield* hasCheck(collection.name))) return entries.map(() => []);
  const [language] = (yield* Call).release.definition.languages;
  const rows = yield* undone(changesFor(collection, entries));
  return yield* Effect.forEach(rows, ({ change: asked }) =>
    Effect.flatMap(readChange(collection, asked, "import"), ({ change }) =>
      findRefusedRecord(collection, change, language),
    ),
  );
});

export const saveRecords = Effect.fnUntraced(function* (
  collection: Collection,
  toSave: ImportInput<"import.save">["entries"],
) {
  const entries = toSave.map(({ entry }) => entry);
  for (const refused of yield* findRefusedRows(collection, entries))
    if (refused.length) return yield* yield* refusalOf(collection, refused);
  yield* transaction(
    Effect.gen(function* () {
      const rows = yield* changesFor(collection, entries);
      const saved = toSave.map(({ entry: { id }, source }, place) => ({
        id,
        source,
        people: rows[place]?.named ?? {},
      }));
      yield* write(
        { changes: rows.map(({ change }) => change) },
        yield* rememberImported(collection, saved),
        { source: "import" },
      );
    }),
  );
});

class Undone<A> {
  readonly value: A;
  constructor(value: A) {
    this.value = value;
  }
}

/** Does it in a transaction that is always undone, and gives what came out of it. */
export const undone = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  transaction(Effect.flatMap(work, (value) => Effect.fail(new Undone(value)))).pipe(
    Effect.catchIf(
      (error): error is Undone<A> => error instanceof Undone,
      ({ value }) => Effect.succeed(value),
    ),
  );

/** Asks every rule of the database about a row, and saves nothing. */
export const checkRecord = (collection: Collection, entry: ImportedEntry) =>
  changesFor(collection, [entry]).pipe(
    Effect.flatMap((rows) =>
      write({ changes: rows.map(({ change }) => change) }, Effect.void, { source: "import" }),
    ),
    undone,
    Effect.asVoid,
  );
