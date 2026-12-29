import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Refusal } from "../refusal.ts";
import { hash } from "../secrets.ts";

export interface Order {
  /** The value to sort by, as SQL. */
  readonly value: string;
  readonly is: "text" | "number";
  readonly direction: "asc" | "desc";
}

const Key = Schema.NullOr(Schema.Union([Schema.String, Schema.Finite]));
type Key = typeof Key.Type;
const Cursor = Schema.StringFromBase64Url.pipe(
  Schema.decodeTo(
    Schema.fromJsonString(Schema.Struct({ query: Schema.String, keys: Schema.Array(Key) })),
  ),
);

/** Ties a cursor to its query, so that it can't continue another one. */
export const fingerprint = (query: readonly Schema.Json[]) =>
  Effect.map(hash(JSON.stringify(query)), (whole) => whole.slice(0, 16));

export const writeCursor = (query: string, keys: readonly Key[]) =>
  Effect.orDie(Schema.encodeEffect(Cursor)({ query, keys }));

const isText = Schema.is(Schema.String);
/** Anybody can write a cursor. Only what breaks ties is never empty. */
const fits = (keys: readonly Key[], order: readonly Order[]) =>
  keys.length === order.length &&
  order.every(({ is }, index) => {
    const key = keys[index] ?? null;
    return key === null ? index < order.length - 1 : isText(key) === (is === "text");
  });

export const readCursor = (cursor: string, query: string, order: readonly Order[]) =>
  Schema.decodeEffect(Cursor)(cursor).pipe(
    Effect.filterOrFail((page) => page.query === query && fits(page.keys, order)),
    Effect.mapBoth({
      onSuccess: ({ keys }) => keys,
      onFailure: () =>
        new Refusal({
          code: "invalid",
          message: "This isn't a cursor of this list.",
          fix: "Pass the nextCursor of the page before, with the same filters and orderBy.",
        }),
    }),
  );

export interface Part {
  readonly text: string;
  readonly values: readonly (string | number)[];
  /** Only what can still differ, because SQLite would sort by a value that all rows share. */
  readonly order: readonly Order[];
}

/**
 * What comes after the last row of a page, nearest first. An index lets SQLite start each part
 * in the right place. Without one, combine the parts to avoid scanning the table for each key.
 * Empty values come first in ascending order and last in descending order.
 */
export function partsAfter(
  order: readonly Order[],
  keys: readonly Key[],
  { scanOnce, filterBindings }: { scanOnce: boolean; filterBindings: number },
): readonly Part[] {
  const parts: Part[] = [];
  for (const [index, { value, direction }] of [...order.entries()].reverse()) {
    const key = keys[index] ?? null;
    const same = order.slice(0, index);
    const equal = same.map((one, at) =>
      keys[at] == null ? `${one.value} IS NULL` : `${one.value} = ?`,
    );
    const values = keys.slice(0, index).flatMap((one) => one ?? []);
    const add = (condition: string, bound: readonly (string | number)[], from: number) =>
      parts.push({
        text: [...equal, condition].join(" AND "),
        values: [...values, ...bound],
        order: order.slice(from),
      });
    if (direction === "asc")
      if (key === null) add(`${value} IS NOT NULL`, [], index);
      else add(`${value} > ?`, [key], index);
    else if (key !== null) {
      add(`${value} < ?`, [key], index);
      // The last one is the ID or the row number, which is never empty.
      if (index < order.length - 1) add(`${value} IS NULL`, [], index + 1);
    }
  }
  if (!scanOnce || parts.length <= 1) return parts;
  const values = parts.flatMap((part) => part.values);
  // SQLite in a Durable Object binds at most 100 values per statement.
  if (filterBindings + values.length > 100) return parts;
  return [
    {
      text: `(${parts.map(({ text }) => `(${text})`).join(" OR ")})`,
      values,
      order,
    },
  ];
}
