import { Refusal, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { ImportedEntry, ImportInput } from "../contract/importing.ts";
import type { Collection } from "../schema/layout.ts";
import type { AskedChange } from "../writing/read-change.ts";
import { write } from "../writing/write.ts";
import { readPeople } from "./people.ts";
import { findImported, findNamed, type NamedPeople, rememberImported } from "./standing.ts";

interface Before {
  /** Whether an earlier import made it. */
  readonly isThere: boolean;
  readonly named?: NamedPeople | undefined;
}

/** One row of a spreadsheet as a change, and whom it names. */
const changeFor = Effect.fnUntraced(function* (
  collection: Collection,
  entry: ImportedEntry,
  { isThere, named }: Before,
) {
  const { name, definition } = collection;
  const { said, owner, values } = yield* readPeople(collection, entry, named);
  const target = { collection: name, id: entry.id };
  const change: AskedChange = isThere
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
  return { said, change };
});

export const saveRecords = (
  collection: Collection,
  toSave: ImportInput<"import.save">["entries"],
) =>
  transaction(
    Effect.gen(function* () {
      const ids = toSave.map(({ entry }) => entry.id);
      const known = yield* findImported(collection, ids);
      const named = yield* findNamed(collection, ids);
      const rows = yield* Effect.forEach(toSave, ({ entry, source }) =>
        Effect.map(
          changeFor(collection, entry, {
            isThere: known.has(entry.id),
            named: named.get(entry.id),
          }),
          ({ said, change }) => ({ change, saved: { id: entry.id, source, people: said } }),
        ),
      );
      const saved = rows.map((row) => row.saved);
      yield* write(
        { changes: rows.map(({ change }) => change) },
        yield* rememberImported(collection, saved),
      );
    }),
  );

const isRight = new Refusal({ code: "condition", message: "This was only a check." });

/** Does it in a transaction that is always undone, so that every rule of the database has its say. */
export const onlyCheck = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  transaction(Effect.andThen(work, Effect.fail(isRight))).pipe(
    Effect.catchIf(
      (error) => error === isRight,
      () => Effect.void,
    ),
  );

export const checkRecord = (collection: Collection, entry: ImportedEntry, isThere: boolean) =>
  onlyCheck(
    Effect.gen(function* () {
      const named = (yield* findNamed(collection, [entry.id])).get(entry.id);
      const { change } = yield* changeFor(collection, entry, { isThere, named });
      yield* write({ changes: [change] });
    }),
  );
