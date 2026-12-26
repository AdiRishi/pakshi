import { checkLimit, Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { filterOf } from "../conditions/sql.ts";
import { readWhere } from "../conditions/tests.ts";
import type { DataInput } from "../contract/index.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { include } from "./include.ts";
import { readPageOf } from "./page.ts";
import { present } from "./present.ts";
import { columnsOf } from "./rows.ts";
import { scopeOf, type Asked } from "./scope.ts";

/** What the caller may see, and of that what they want. */
const conditionsOf = Effect.fnUntraced(function* (
  collection: Collection,
  input: Asked & Pick<DataInput<"data.list">, "where">,
) {
  const scope = yield* scopeOf(collection, input);
  const filter = filterOf(
    collection,
    yield* Effect.fromResult(readWhere(collection, input.where)),
    "e",
  );
  return {
    text: `${scope.text} AND ${filter.text}`,
    values: [...scope.values, ...filter.values],
  };
});

export const list = Effect.fnUntraced(function* (input: DataInput<"data.list">) {
  const { mine, orderBy, cursor, withPrivate, language, currency } = input;
  const collection = yield* findCollection(input.collection);
  const { rows, nextCursor } = yield* readPageOf({
    collection,
    columns: columnsOf(collection, "e", false),
    wanted: yield* conditionsOf(collection, input),
    orderBy,
    newest: isContent(collection.definition) ? "publishedAt" : "createdAt",
    limit: yield* checkLimit(input.limit),
    cursor,
    withPrivate,
    list: [mine, currency ?? null],
    currency,
  });
  const shown = yield* present(collection, rows, { withPrivate, whole: false, currency });
  const collections = yield* (yield* Collections).all;
  const items = yield* include(collections, collection, shown, input.include, {
    language,
    currency,
  });
  return { items, nextCursor };
});

export const count = Effect.fnUntraced(function* (input: DataInput<"data.count">) {
  const { sql } = yield* Database;
  const collection = yield* findCollection(input.collection);
  const wanted = yield* conditionsOf(collection, input);
  const [row] = yield* sql.unsafe<{ entries: number }>(
    `SELECT count(*) AS entries FROM ${collection.source} e WHERE ${wanted.text}`,
    wanted.values,
  );
  return row?.entries ?? 0;
});
