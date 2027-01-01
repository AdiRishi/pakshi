import { isPrivate } from "@repo/definition";
import { filesIn, findFiles, isOutdated, keyOf, textOf } from "@repo/fields";
import type { InputOf } from "@repo/module/contract";
import { Call, Database, defineModule, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ItemValues, published } from "../contract/published.ts";
import { collectionsToRead } from "../previews/previews.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import { fieldsOf } from "../schema/layout.ts";
import { literal } from "../schema/text.ts";
import { currenciesFor } from "./currencies.ts";
import { get } from "./get.ts";
import { conditionsOf, list } from "./list.ts";
import { rightsTo, visitorRights } from "./opened.ts";
import { present } from "./present.ts";
import { columnsOf, readSaved, storedIn } from "./rows.ts";
import { chooseLanguage, seenIn, sourceFor } from "./scope.ts";
import { textsIn } from "./texts.ts";

type Input<Name extends keyof (typeof published)["operations"]> = InputOf<typeof published, Name>;

const asVisitors = { include: [], withPrivate: false } as const;

/** Reads live entries in the caller's language and currency, even in a preview. */
export const readPublished = Effect.fnUntraced(function* (
  asked: Input<"read"> & {
    readonly withPrivate?: boolean;
    readonly whole?: boolean;
    readonly needs?: (name: string) => boolean;
  },
) {
  if (!asked.ids.length) return {};
  const { sql } = yield* Database;
  const collection = yield* findCollection(asked.collection);
  const language = yield* chooseLanguage(asked.language);
  // Ordered by nothing, or SQLite walks through the whole collection to save the sorting.
  const rows = yield* readSaved(
    sql.unsafe(
      `SELECT ${columnsOf(collection, "e", asked.whole ?? false, asked.needs)} FROM json_each(?) wanted
        CROSS JOIN ${collection.source} e ON e.id = wanted.value AND e.language = ?`,
      [JSON.stringify(asked.ids), language],
    ),
  );
  const shown = yield* present(collection, rows, {
    withPrivate: false,
    ...(asked.withPrivate && (yield* rightsTo(collection, rows, { withPrivate: true }))),
    needs: asked.needs,
    whole: asked.whole ?? false,
    currencies: yield* currenciesFor(asked.currency),
  });
  return Object.fromEntries(shown.map((item) => [textOf(item.id), item]));
});

const texts = Effect.fnUntraced(function* (asked: Input<"texts">) {
  const { sql } = yield* Database;
  const collection = yield* findCollection(asked.collection);
  const rows = yield* readSaved(sql`
    SELECT ${sql.literal(columnsOf(collection, "e", true))} FROM ${sql(collection.table)} e
    WHERE ${isOneOf(sql, "e.id", asked.ids)} AND ${isOneOf(sql, "e.language", asked.languages)}`);
  const all = fieldsOf(collection.definition);
  const entries = rows.map((row) => ({ row, stored: storedIn(collection, row) }));
  const isHidden = (name: string) => {
    const field = all[name];
    return field && isPrivate(field);
  };
  const visitor =
    (yield* Call).visitor && asked.fields.some(isHidden)
      ? yield* visitorRights(collection, rows)
      : null;
  const hasSubtitles = asked.fields.some((one) => all[one]?.kind === "transcript");
  const fileOf = yield* findFiles(
    hasSubtitles ? entries.flatMap(({ stored }) => filesIn(all, stored)) : [],
  );
  return entries.map(({ row, stored }) => {
    // Nobody finds a film by the subtitles of the one that was there before.
    const isHeard = (name: string) => {
      if (visitor && isHidden(name) && !visitor.opens(textOf(row.id))) return false;
      const known = collection.fields.get(name);
      const value = known && stored[known.key];
      return !known || !isOutdated(all, known.field, stored, value ?? null, fileOf);
    };
    return {
      id: textOf(row.id),
      language: textOf(row.language),
      fields: textsIn(collection, stored, asked.fields.filter(isHeard)),
    };
  });
});

const readItems = rowsOf(
  Schema.Struct({
    entry: Schema.String,
    item: Schema.String,
    values: Schema.fromJsonString(ItemValues),
  }),
);

const items = Effect.fnUntraced(function* (asked: Input<"items">) {
  const { sql } = yield* Database;
  const { name, table, definition } = yield* findCollection(asked.collection);
  const field = definition.fields[asked.list];
  if (field?.kind !== "list")
    return yield* Effect.die(new Error(`${name} has no list ${asked.list}.`));
  const values = (asked.fields ?? []).map((one) => {
    const inside = field.fields[one];
    const path = inside ? literal(`$."${keyOf(one, inside)}"`) : "NULL";
    return `${literal(one)}, item.value -> ${path}`;
  });
  return yield* readItems(sql`SELECT DISTINCT e.id AS entry, item.value ->> 'id' AS item,
      json_object(${sql.literal(values.join(", "))}) AS "values"
    FROM ${sql(table)} e, json_each(e.more, ${`$."${keyOf(asked.list, field)}"`}) item
    WHERE ${isOneOf(sql, "e.id", asked.ids)}`);
});

const readIds = rowsOf(Schema.Struct({ id: Schema.String }));

const ids = Effect.fnUntraced(function* (asked: Input<"ids">) {
  const { sql } = yield* Database;
  const collection = yield* findCollection(asked.collection);
  if (!asked.matching)
    return (yield* readIds(sql`SELECT DISTINCT id FROM ${sql(collection.table)}`)).map(
      ({ id }) => id,
    );
  const source = yield* seenIn(collection, asked.matching);
  const wanted = yield* conditionsOf(source, asked.matching);
  const matches = yield* readIds(
    sql.unsafe(
      `SELECT e.id FROM ${sourceFor(source, wanted)} e WHERE ${wanted.text}`,
      wanted.values,
    ),
  );
  return matches.map(({ id }) => id);
});

/** It has no tables of its own, so it is a part of the module `data`. */
export const publishedModule = defineModule(published, {
  migrations: [],
  handlers: {
    find: (asked) =>
      Effect.provideServiceEffect(get({ ...asVisitors, ...asked }), Collections, collectionsToRead),
    list: (asked) =>
      Effect.provideServiceEffect(
        list({ ...asVisitors, ...asked, where: {}, orderBy: [] }),
        Collections,
        collectionsToRead,
      ),
    read: readPublished,
    texts,
    items,
    ids,
  },
});
