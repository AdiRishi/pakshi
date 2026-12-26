import type { Accounts, CurrentAccount } from "@repo/accounts";
import { filesIn, findFiles, isOutdated, textOf } from "@repo/fields";
import type { Files } from "@repo/files";
import type { siteListing } from "@repo/module/contract";
import { Call, Database, type Refusal } from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import type { DataInput, Row } from "../contract/index.ts";
import { collectionsToRead } from "../previews/previews.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import { fieldsOf } from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";
import { get } from "./get.ts";
import { list } from "./list.ts";
import { present } from "./present.ts";
import { columnsOf, storedIn, type SavedRow } from "./rows.ts";
import { chooseLanguage } from "./scope.ts";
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
    /** One entry as `data.get` finds it, also a draft that this browser previews. */
    readonly find: (
      collection: string,
      by: DataInput<"data.get">["by"],
      language: string | null,
    ) => Effect.Effect<Row | null, Refusal | SqlError, Call>;
    /** A page of entries as `data.list` answers, the newest first. */
    readonly list: (
      collection: string,
      page: Pick<DataInput<"data.list">, "language" | keyof typeof siteListing>,
    ) => Effect.Effect<
      {
        readonly items: readonly Row[];
        readonly nextCursor: string | null;
        readonly total: number | null;
      },
      Refusal | SqlError,
      Call
    >;
    /** The entries as a list shows them, by their ID. One that isn't published is left out. */
    readonly read: (
      collection: string,
      ids: readonly string[],
      language: string | null,
      currency?: string,
    ) => Effect.Effect<ReadonlyMap<string, Row>, SqlError, Call>;
    /** What the entries say in these fields. There is one for each language that they are published in. */
    readonly texts: (
      collection: string,
      ids: readonly string[],
      asked: { readonly fields: readonly string[]; readonly languages: readonly string[] },
    ) => Effect.Effect<readonly EntryTexts[], SqlError, Call>;
    /** Selects all entries of a collection that are published in some language, by `collection` and `id`. */
    readonly names: (collection: string) => Effect.Effect<Statement<object>, SqlError, Call>;
  }
>()("@repo/data/Published") {
  static readonly layer = Layer.effect(
    Published,
    Effect.gen(function* () {
      const services = yield* Effect.context<Services>();
      const { sql } = yield* Database;
      const inModule = <A, E>(work: Effect.Effect<A, E, Services | Call>) =>
        Effect.provideContext(work, services);
      const open = (name: string) => Effect.orDie(findCollection(name));
      const asVisitors = { include: [], withPrivate: false } as const;

      return Published.of({
        find: (collection, by, language) =>
          get({ ...asVisitors, collection, by, language }).pipe(
            Effect.provideServiceEffect(Collections, collectionsToRead),
            Effect.catchTag("RuleBroken", Effect.die),
            inModule,
          ),
        list: (collection, page) =>
          list({ ...asVisitors, ...page, collection, where: {}, orderBy: [] }).pipe(
            Effect.provideServiceEffect(Collections, collectionsToRead),
            Effect.catchTag("RuleBroken", Effect.die),
            inModule,
          ),
        read: Effect.fnUntraced(function* (name, ids, asked, currency) {
          if (!ids.length) return new Map();
          const collection = yield* open(name);
          const language = yield* Effect.orDie(chooseLanguage(asked));
          // Ordered by nothing, or SQLite walks through the whole collection to save the sorting.
          const rows = yield* sql.unsafe<SavedRow>(
            `SELECT ${columnsOf(collection, "e", false)} FROM json_each(?) wanted
              CROSS JOIN ${collection.source} e ON e.id = wanted.value AND e.language = ?`,
            [JSON.stringify(ids), language],
          );
          const shown = yield* present(collection, rows, {
            withPrivate: false,
            whole: false,
            currency,
          });
          return new Map(shown.map((item) => [textOf(item.id), item]));
        }, inModule),
        texts: Effect.fnUntraced(function* (name, ids, { fields, languages }) {
          const collection = yield* inModule(open(name));
          const rows = yield* sql.unsafe<SavedRow>(
            `SELECT ${columnsOf(collection, "e", true)} FROM ${identifier(collection.table)} e
              WHERE e.id IN (SELECT value FROM json_each(?))
                AND e.language IN (SELECT value FROM json_each(?))`,
            [JSON.stringify(ids), JSON.stringify(languages)],
          );
          const all = fieldsOf(collection.definition);
          const entries = rows.map((row) => ({ row, stored: storedIn(collection, row) }));
          const hasSubtitles = fields.some((one) => all[one]?.kind === "transcript");
          const fileOf = yield* findFiles(
            hasSubtitles ? entries.flatMap(({ stored }) => filesIn(all, stored)) : [],
          );
          return entries.map(({ row, stored }) => {
            // Nobody finds a film by the subtitles of the one that was there before.
            const isHeard = (name: string) => {
              const known = collection.fields.get(name);
              const value = known && stored[known.key];
              return !known || !isOutdated(all, known.field, stored, value ?? null, fileOf);
            };
            return {
              id: String(row.id),
              language: String(row.language),
              fields: textsIn(collection, stored, fields.filter(isHeard)),
            };
          });
        }, inModule),
        names: Effect.fnUntraced(function* (name) {
          const { table } = yield* inModule(open(name));
          return sql.unsafe(
            `SELECT DISTINCT ${literal(name)} AS collection, id FROM ${identifier(table)}`,
          );
        }),
      });
    }),
  );
}
