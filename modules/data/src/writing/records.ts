import type { InputOf } from "@repo/module/contract";
import { Call, defineModule, Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { type ReadyRecord, records, type RecordName } from "../contract/records.ts";
import { namesOnlyOf } from "../reading/scope.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import type { Change } from "./changes.ts";
import { useFiles } from "./files.ts";
import { describe, find, goingWith } from "./looking.ts";
import { refuseGoing } from "./needed.ts";
import { partsFor } from "./parts-for.ts";
import { carryOut, type Part } from "./parts.ts";
import { readNew } from "./read-values.ts";

const save = Effect.fnUntraced(function* (changes: readonly Change[], more: readonly Part[] = []) {
  const collections = yield* (yield* Collections).all;
  const parts = yield* partsFor(collections, changes, yield* Clock.currentTimeMillis);
  yield* carryOut([...parts, ...more]);
});

const prepare = Effect.fnUntraced(function* (input: InputOf<typeof records, "prepare">) {
  const mine = input.areTheirs ? yield* namesOnlyOf : null;
  return yield* Effect.forEach(
    input.records,
    Effect.fnUntraced(function* (asked) {
      const collection = yield* findCollection(asked.collection);
      const { name, definition } = collection;
      if (definition.made !== "records" || (definition.owned && asked.accountId === null))
        return yield* new Refusal({
          code: "invalid",
          message:
            definition.made === "records"
              ? `A record of ${name} belongs to an account, and nobody is signed in.`
              : `A payment can only create records, and ${name} is made with ${definition.made}().`,
          collection: name,
        });
      const { version, values, generatedSlugs } = yield* readNew(collection, asked, mine);
      return {
        collection: name,
        id: asked.id,
        version,
        values,
        generatedSlugs: Object.fromEntries(generatedSlugs),
        accountId: asked.accountId,
        paymentId: asked.paymentId,
        namesOnlyOf: mine,
      } satisfies ReadyRecord;
    }),
  );
});

const hold = Effect.fnUntraced(function* ({
  records: ready,
  until,
  by,
}: InputOf<typeof records, "hold">) {
  const { visitor, rememberGuest } = yield* Call;
  if (by === visitor?.guest) rememberGuest();
  yield* refuseGoing(ready);
  const made = yield* Effect.forEach(
    ready,
    Effect.fnUntraced(function* ({ collection: name, generatedSlugs, namesOnlyOf: mine, ...one }) {
      const collection = yield* findCollection(name);
      const slugs = new Map(Object.entries(generatedSlugs));
      const record = { ...one, generatedSlugs: slugs, hold: { until, by } };
      const change: Change = { change: "create", collection, record, mine };
      return { change, files: yield* useFiles(collection, one.id, one.values) };
    }),
  );
  yield* save(
    made.map(({ change }) => change),
    made.flatMap(({ files }) => files),
  );
});

/** Makes the same change to each of these records. */
const saveEach = Effect.fnUntraced(function* (
  names: readonly RecordName[],
  changeOf: (collection: Change["collection"], id: string) => Change,
) {
  const changes = yield* Effect.forEach(names, ({ collection, id }) =>
    Effect.map(findCollection(collection), (found) => changeOf(found, id)),
  );
  yield* save(changes);
});
const only = (id: string) => ({ where: { text: "e.id = ?", values: [id] }, account: null });

/** It has no tables of its own, so it is a part of the module `data`. */
export const recordsModule = defineModule(records, {
  migrations: [],
  handlers: {
    prepare,
    hold,
    keep: ({ records: names, hold: longer }) =>
      Effect.andThen(
        refuseGoing(names),
        saveEach(names, (collection, id) => ({ change: "keep", collection, id, hold: longer })),
      ),
    release: ({ records: names }) =>
      saveEach(names, (collection, id) => ({ change: "release", collection, target: only(id) })),
    remove: ({ records: names }) =>
      saveEach(names, (collection, id) => ({
        change: "delete",
        collection,
        target: only(id),
        condition: null,
        mayBeGone: true,
        evenIfUsed: true,
        forever: false,
      })),
    going_with: ({ records: names }) => goingWith(names),
    find,
    describe: ({ records: names }) => describe(names),
  },
});
