import { Database, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { filterOf, valueOf } from "../conditions/sql.ts";
import { comparable, readWhere } from "../conditions/tests.ts";
import type { DataInput } from "../contract/index.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import { holdsMany, isContent, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import {
  fingerprint,
  partsAfter,
  readCursor,
  writeCursor,
  type Order,
  type Part,
} from "./cursor.ts";
import { include } from "./include.ts";
import { present } from "./present.ts";
import { columnsOf, type SavedRow } from "./rows.ts";
import { scopeOf, type Asked } from "./scope.ts";

const mostAtOnce = 100;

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

/** Two entries can share everything that somebody sorts by, so the ID always decides in the end. */
const orderOf = Effect.fnUntraced(function* (
  collection: Collection,
  asked: DataInput<"data.list">["orderBy"],
) {
  const newest = isContent(collection.definition) ? "publishedAt" : "createdAt";
  const chosen = asked.length ? asked : ([[newest, "desc"]] as const);
  for (const [name] of chosen) {
    const field = comparable(collection, name);
    if (!field || holdsMany(field))
      return yield* new Refusal({
        code: "invalid",
        message: `${collection.name} can't be sorted by ${name}.`,
        collection: collection.name,
        fields: [name],
      });
  }
  const order = chosen.map(([name, direction]): Order => ({
    value: valueOf(collection, name, "e"),
    direction,
  }));
  return [...order, { value: "e.id", direction: order.at(-1)?.direction ?? "desc" }] as const;
});

/** One page. An entry that is added while somebody turns the pages never repeats or hides another. */
export const list = Effect.fnUntraced(function* (input: DataInput<"data.list">) {
  const { limit, cursor } = input;
  if (limit < 1 || limit > mostAtOnce)
    return yield* new Refusal({
      code: "invalid",
      message: `limit is ${limit}, and can be from 1 to ${mostAtOnce}.`,
      fix: "Use nextCursor for the rest, or all().",
    });
  const { sql, batch } = yield* Database;
  const collection = yield* findCollection(input.collection);
  const wanted = yield* conditionsOf(collection, input);
  const order = yield* orderOf(collection, input.orderBy);
  const query = yield* fingerprint([
    input.collection,
    input.mine,
    wanted.text,
    wanted.values,
    [...input.orderBy],
  ]);

  const whole: Part = { text: "1", values: [], order };
  const parts =
    cursor === null ? [whole] : partsAfter(order, yield* readCursor(cursor, query, order));
  const keys = order.map(({ value }, index) => `${value} AS key${index}`).join(", ");
  const found = yield* batch(
    parts.map((part) =>
      sql.unsafe<SavedRow>(
        `SELECT ${columnsOf(collection, "e", false)}, ${keys} FROM ${identifier(collection.table)} e
          WHERE ${wanted.text} AND ${part.text}
          ORDER BY ${part.order.map(({ value, direction }) => `${value} ${direction}`).join(", ")}
          LIMIT ${limit + 1}`,
        [...wanted.values, ...part.values],
      ),
    ),
  );
  const rows = found.flat();
  const page = rows.slice(0, limit);
  const last = page.at(-1);

  const shown = { withPrivate: input.withPrivate, whole: false };
  const collections = yield* (yield* Collections).all;
  const items = yield* include(
    collections,
    collection,
    yield* present(collection, page, shown),
    input.include,
    input.language,
  );
  const nextCursor =
    last && rows.length > limit
      ? yield* writeCursor(
          query,
          order.map((_, index) => last[`key${index}`] ?? null),
        )
      : null;
  return { items, nextCursor };
});

export const count = Effect.fnUntraced(function* (input: DataInput<"data.count">) {
  const { sql } = yield* Database;
  const collection = yield* findCollection(input.collection);
  const wanted = yield* conditionsOf(collection, input);
  const [row] = yield* sql.unsafe<{ entries: number }>(
    `SELECT count(*) AS entries FROM ${identifier(collection.table)} e WHERE ${wanted.text}`,
    wanted.values,
  );
  return row?.entries ?? 0;
});
