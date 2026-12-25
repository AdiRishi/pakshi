import type { Accounts, CurrentAccount } from "@repo/accounts";
import { textOf } from "@repo/fields";
import type { Files } from "@repo/files";
import { Call, Database } from "@repo/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { SqlError } from "effect/sql/SqlError";

import type { Row } from "../contract/index.ts";
import type { EntryNames } from "../published-changes.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import { identifier, literal } from "../schema/text.ts";
import { list } from "./list.ts";
import { columnsOf, storedIn, type SavedRow } from "./rows.ts";
import { textsIn, type FieldText } from "./texts.ts";

export interface EntryTexts {
  readonly id: string;
  readonly language: string;
  readonly fields: readonly FieldText[];
}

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
    /** What the entries say in these fields. There is one for each language that they are published in. */
    readonly texts: (
      collection: string,
      ids: readonly string[],
      asked: { readonly fields: readonly string[]; readonly languages: readonly string[] },
    ) => Effect.Effect<readonly EntryTexts[], SqlError, Call>;
    /** All entries of a collection that are published in some language. */
    readonly names: (collection: string) => Effect.Effect<EntryNames, SqlError, Call>;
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
        texts: Effect.fnUntraced(function* (name, ids, { fields, languages }) {
          const collection = yield* inModule(find(name));
          const rows = yield* sql.unsafe<SavedRow>(
            `SELECT ${columnsOf(collection, "e", true)} FROM ${identifier(collection.table)} e
              WHERE e.id IN (SELECT value FROM json_each(?))
                AND e.language IN (SELECT value FROM json_each(?))`,
            [JSON.stringify(ids), JSON.stringify(languages)],
          );
          return rows.map((row) => ({
            id: String(row.id),
            language: String(row.language),
            fields: textsIn(collection, storedIn(collection, row), fields),
          }));
        }),
        names: Effect.fnUntraced(function* (name) {
          const { table } = yield* inModule(find(name));
          return sql.unsafe(
            `SELECT DISTINCT ${literal(name)} AS collection, id FROM ${identifier(table)}`,
          );
        }),
      });
    }),
  );
}
