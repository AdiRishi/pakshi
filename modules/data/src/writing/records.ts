import type { Accounts, CurrentAccount } from "@repo/accounts";
import { Files } from "@repo/files";
import { Call, Database, Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import type { Row } from "../contract/index.ts";
import { namesOnlyOf } from "../reading/scope.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import type { Change, NewRecord } from "./changes.ts";
import { useFiles } from "./files.ts";
import { describe, find, goingWith, type FoundRecord, type RecordName } from "./looking.ts";
import { partsFor } from "./parts-for.ts";
import { asStatements } from "./parts.ts";
import { readNew } from "./read-values.ts";

export interface RecordToMake {
  readonly collection: string;
  readonly id: string;
  /** In wire form, as the site gives them. */
  readonly values: Row;
  /** Whose it is, in a collection with `owned: true`. */
  readonly accountId: string | null;
  /** The payment that creates it. */
  readonly paymentId: string;
}

type Statements = Effect.Effect<readonly Statement<object>[], Refusal | SqlError, Call>;

/**
 * Records for the batches of other modules. Put all the statements of one call into the batch, in
 * their order. The batch fails with `RuleBroken` if a record can't have its place, and `refusalOf`
 * says why.
 *
 * @effect-expect-leaking Call
 */
export class Records extends Context.Service<
  Records,
  {
    /**
     * Saves them. One that was held under the same ID takes the place of its hold, also when less
     * fits there by now. So don't release that hold first.
     */
    readonly create: (records: readonly RecordToMake[]) => Statements;
    /**
     * Keeps their places until a time. No read finds them, and only `left` counts them, except for
     * whoever holds them. `by` is that visitor: the ID of the account, or else the guest. If a visitor
     * asks for them, `areTheirs` keeps the values from naming a record or a file of somebody else.
     */
    readonly hold: (
      records: readonly RecordToMake[],
      until: { readonly until: Date; readonly by: string; readonly areTheirs: boolean },
    ) => Statements;
    /**
     * Makes held ones real, or keeps them held until another time. It also works after a hold ran
     * out, if their places are still free.
     */
    readonly keep: (
      records: readonly RecordName[],
      hold: { readonly until: Date; readonly by: string } | null,
    ) => Statements;
    /** Gives held places back. It does nothing to one that ran out, or that is a record by now. */
    readonly release: (records: readonly RecordName[]) => Statements;
    /**
     * Deletes them, with what `whenDeleted: "delete"` says must go too. Unlike a `delete` of the
     * site, nothing that points at them stops it.
     */
    readonly delete: (records: readonly RecordName[]) => Statements;
    /** These and what would go with them if they were deleted now. */
    readonly goingWith: (
      records: readonly RecordName[],
    ) => Effect.Effect<readonly RecordName[], Refusal | SqlError, Call>;
    /** Whose a record is, and whether somebody deleted it. `null` if there never was one. */
    readonly find: (
      record: RecordName,
    ) => Effect.Effect<FoundRecord | null, Refusal | SqlError, Call>;
    /** As the site reads them, by collection. Deleted ones are there for 30 days. */
    readonly describe: (
      records: readonly RecordName[],
    ) => Effect.Effect<{ readonly [collection: string]: readonly Row[] }, SqlError, Call>;
  }
>()("@repo/data/Records") {
  static readonly layer = Layer.effect(
    Records,
    Effect.gen(function* () {
      const services = yield* Effect.context<
        Database | Files | Accounts | CurrentAccount | Collections
      >();

      const build = Effect.fnUntraced(function* (changes: readonly Change[]) {
        const collections = yield* (yield* Collections).all;
        const parts = yield* partsFor(collections, changes, yield* Clock.currentTimeMillis);
        return yield* asStatements(parts);
      });
      const make = Effect.fnUntraced(function* (
        records: readonly RecordToMake[],
        hold: NewRecord["hold"],
        mine: string | null,
      ) {
        const ready = yield* Effect.forEach(
          records,
          Effect.fnUntraced(function* (asked) {
            const collection = yield* findCollection(asked.collection);
            if (
              collection.definition.made !== "records" ||
              (collection.definition.owned && asked.accountId === null)
            )
              return yield* new Refusal({
                code: "invalid",
                message:
                  collection.definition.made === "records"
                    ? `A record of ${collection.name} belongs to an account, and nobody is signed in.`
                    : `A payment can only create records, and ${collection.name} is made with ${collection.definition.made}().`,
                collection: collection.name,
              });
            const { paymentId } = asked;
            const record = { ...(yield* readNew(collection, asked, mine)), paymentId, hold };
            const change: Change = { change: "create", collection, record, mine };
            return { change, files: yield* useFiles(collection, record.id, record.values) };
          }),
        );
        const statements = yield* build(ready.map(({ change }) => change));
        return [...statements, ...ready.flatMap(({ files }) => files)];
      });
      const each = Effect.fnUntraced(function* (
        records: readonly RecordName[],
        change: "release" | "delete",
      ) {
        const changes = yield* Effect.forEach(records, ({ collection: name, id }) =>
          Effect.map(findCollection(name), (collection): Change => {
            const target = { where: { text: "e.id = ?", values: [id] }, account: null };
            return change === "release"
              ? { change, collection, target }
              : {
                  change,
                  collection,
                  target,
                  condition: null,
                  mayBeGone: true,
                  evenIfUsed: true,
                  forever: false,
                };
          }),
        );
        return yield* build(changes);
      });

      return Records.of({
        create: (records) => Effect.provideContext(make(records, null, null), services),
        hold: Effect.fnUntraced(function* (records, { until, by, areTheirs }) {
          const { visitor, rememberGuest } = yield* Call;
          if (by === visitor?.guest) rememberGuest();
          const mine = areTheirs ? yield* namesOnlyOf : null;
          return yield* make(records, { until: until.getTime(), by }, mine);
        }, Effect.provideContext(services)),
        release: (records) => Effect.provideContext(each(records, "release"), services),
        delete: (records) => Effect.provideContext(each(records, "delete"), services),
        keep: Effect.fnUntraced(function* (records, hold) {
          const changes = yield* Effect.forEach(records, ({ collection: name, id }) =>
            Effect.map(findCollection(name), (collection): Change => ({
              change: "keep",
              collection,
              id,
              hold: hold && { until: hold.until.getTime(), by: hold.by },
            })),
          );
          return yield* build(changes);
        }, Effect.provideContext(services)),
        goingWith: (records) => Effect.provideContext(goingWith(records), services),
        find: (record) => Effect.provideContext(find(record), services),
        describe: (records) => Effect.provideContext(describe(records), services),
      });
    }),
  );
}
