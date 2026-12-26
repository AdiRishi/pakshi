import { checkPage, Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { DataInput } from "../contract/index.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { withoutOwners } from "./approved.ts";
import { currenciesFor } from "./currencies.ts";
import { readFilter } from "./filter.ts";
import { include } from "./include.ts";
import { rightsTo } from "./opened.ts";
import { readPageOf } from "./page.ts";
import { present } from "./present.ts";
import { columnsOf } from "./rows.ts";
import { asksForThemselves, scopeOf, seenIn } from "./scope.ts";
import { needsAddresses, readSelect } from "./select.ts";

/** Whether a visitor also reads entries that aren't theirs to open. */
export const isForEverybody = ({ definition, latest }: Collection) =>
  isContent(definition) || latest !== undefined;

/** What the caller may see, and of that what they want. The collection is as `seenIn` gives it. */
export const conditionsOf = Effect.fnUntraced(function* (
  collection: Collection,
  input: Pick<DataInput<"data.list">, "where" | "language" | "fallback">,
) {
  const scope = yield* scopeOf(collection);
  const reader = {
    collections: yield* (yield* Collections).all,
    asked: input,
  };
  const filter = yield* readFilter(collection, input.where, reader);
  return {
    text: `${scope.text} AND (${filter.text})`,
    values: [...scope.values, ...filter.values],
  };
});

export const list = Effect.fnUntraced(function* (input: DataInput<"data.list">) {
  const { orderBy, withPrivate } = input;
  const currencies = yield* currenciesFor(input.currency);
  const collection = yield* seenIn(yield* findCollection(input.collection), input, input.latest);
  const isForThemselves = yield* asksForThemselves;
  const { needs, pick } = yield* readSelect(collection, input);
  const { rows, nextCursor, total } = yield* readPageOf({
    ...(yield* checkPage(input)),
    collection,
    columns: columnsOf(collection, "e", false, needsAddresses(needs)),
    wanted: yield* conditionsOf(collection, input),
    orderBy,
    newest: isContent(collection.definition) ? "publishedAt" : "createdAt",
    // Nobody knows before the list is read which of its entries a visitor may open.
    withPrivate: withPrivate && !(isForThemselves && isForEverybody(collection)),
    list: [isForThemselves, input.latest === true],
    currencies,
  });
  const shown = yield* present(collection, rows, {
    withPrivate,
    ...(yield* rightsTo(collection, rows, { withPrivate })),
    whole: false,
    needs,
    currencies,
  });
  const collections = yield* (yield* Collections).all;
  const asked = { ...input, currencies };
  const all = yield* include(collections, collection, shown, input.include, asked);
  const items = yield* withoutOwners(collection, all);
  return { items: items.map(pick), nextCursor, total };
});

const readCount = rowsOf(Schema.Struct({ entries: Schema.Int }));

export const count = Effect.fnUntraced(function* (input: DataInput<"data.count">) {
  const { sql } = yield* Database;
  const collection = yield* seenIn(yield* findCollection(input.collection), input, input.latest);
  const wanted = yield* conditionsOf(collection, input);
  const [row] = yield* readCount(
    sql.unsafe(
      `SELECT count(*) AS entries FROM ${collection.source} e WHERE ${wanted.text}`,
      wanted.values,
    ),
  );
  return row?.entries ?? 0;
});
