import type { Accounts, CurrentAccount } from "@repo/accounts";
import { textOf } from "@repo/fields";
import type { Files } from "@repo/files";
import { Call, Database } from "@repo/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { SqlError } from "effect/sql/SqlError";

import type { Row } from "../contract/index.ts";
import type { EntryName } from "../publishing/draft.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import { identifier } from "../schema/text.ts";
import { list } from "./list.ts";
import { columnsOf, storedIn, type SavedRow } from "./rows.ts";
import { textsIn, type FieldText } from "./texts.ts";

type Services = Database | Files | Accounts | CurrentAccount | Collections;

/**
 * What visitors can read now, for modules that find it in another way. They name collections of the
 * definition, so an unknown one is a mistake of ours.
 *
 * @effect-expect-leaking Call
 */
export class Published extends Context.Service<
  Published,
  {
    /** The entries as a list shows them, by their ID. One that isn't published is left out. */
    readonly read: (
      collection: string,
      ids: readonly string[],
      language: string | null,
    ) => Effect.Effect<ReadonlyMap<string, Row>, SqlError, Call>;
    /** What an entry says in these fields, for each language that it is published in. */
    readonly texts: (
      entry: EntryName,
      fields: readonly string[],
    ) => Effect.Effect<ReadonlyMap<string, readonly FieldText[]>, SqlError, Call>;
    /** All entries that are published in some language, in the order of their IDs. */
    readonly ids: (collection: string) => Effect.Effect<readonly string[], SqlError, Call>;
  }
>()("@repo/data/Published") {
  static readonly layer = Layer.effect(
    Published,
    Effect.gen(function* () {
      const services = yield* Effect.context<Services>();
      const { sql } = yield* Database;
      const inModule = <A, E>(work: Effect.Effect<A, E, Services | Call>) =>
        Effect.provideContext(work, services);
      const find = (name: string) => Effect.orDie(findCollection(name));

      return Published.of({
        read: (collection, ids, language) =>
          list({
            collection,
            language,
            where: { id: { in: ids } },
            mine: false,
            include: [],
            withPrivate: false,
            orderBy: [],
            limit: ids.length,
            cursor: null,
          }).pipe(
            Effect.catchTags({ Refusal: Effect.die, RuleBroken: Effect.die }),
            Effect.map(({ items }) => new Map(items.map((item) => [textOf(item.id), item]))),
            inModule,
          ),
        texts: Effect.fnUntraced(function* ({ collection: name, id }, fields) {
          const { languages } = (yield* Call).release.definition;
          const collection = yield* inModule(find(name));
          const rows = yield* sql.unsafe<SavedRow>(
            `SELECT ${columnsOf(collection, "e", true)} FROM ${identifier(collection.table)} e
              WHERE e.id = ? AND e.language IN (SELECT value FROM json_each(?))`,
            [id, JSON.stringify(languages)],
          );
          return new Map(
            rows.map((row) => [
              String(row.language),
              textsIn(collection, storedIn(collection, row), fields),
            ]),
          );
        }),
        ids: Effect.fnUntraced(function* (name) {
          const { table } = yield* inModule(find(name));
          const rows = yield* sql.unsafe<{ id: string }>(
            `SELECT DISTINCT id FROM ${identifier(table)} ORDER BY id`,
          );
          return rows.map(({ id }) => id);
        }),
      });
    }),
  );
}
