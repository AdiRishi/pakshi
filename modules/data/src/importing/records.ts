import { Database, Refusal, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { ImportedEntry, ImportInput } from "../contract/importing.ts";
import type { Change } from "../contract/index.ts";
import type { Collection } from "../schema/layout.ts";
import { write } from "../writing/write.ts";
import { withPeople } from "./people.ts";
import { findImported, rememberImported } from "./standing.ts";

/**
 * One row of a spreadsheet as a change. `isThere` says that an earlier import made it. If the file
 * names somebody else by now, the record is theirs before anything else changes.
 */
const changeFor = Effect.fnUntraced(function* (
  collection: Collection,
  entry: ImportedEntry,
  isThere: boolean,
) {
  const { name, table, definition } = collection;
  const { owner, values } = yield* withPeople(collection, entry);
  const target = { collection: name, id: entry.id };
  if (!isThere) {
    const whole = definition.owned ? { ...values, accountId: owner } : values;
    return { ...target, change: "create", values: whole } satisfies Change;
  }
  if (definition.owned) {
    const { sql } = yield* Database;
    yield* Effect.orDie(sql`UPDATE ${sql(table)} SET account_id = ${owner}
      WHERE id = ${entry.id} AND account_id IS NOT ${owner}`);
  }
  return { ...target, change: "update", values, if: null } satisfies Change;
});

export const saveRecords = (
  collection: Collection,
  toSave: ImportInput<"import.save">["entries"],
) =>
  transaction(
    Effect.gen(function* () {
      const saved = toSave.map(({ entry: { id }, source }) => ({ id, source }));
      const known = yield* findImported(
        collection,
        saved.map(({ id }) => id),
      );
      const changes = yield* Effect.forEach(toSave, ({ entry }) =>
        changeFor(collection, entry, known.has(entry.id)),
      );
      yield* write({ changes }, yield* rememberImported(collection, saved));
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
    Effect.flatMap(changeFor(collection, entry, isThere), (change) => write({ changes: [change] })),
  );
