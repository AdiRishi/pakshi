import { Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Scalar } from "../values/scalars.ts";

export interface Order {
  /** The value to sort by, as SQL. */
  readonly value: string;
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
  Effect.promise(async () => {
    const bytes = new TextEncoder().encode(JSON.stringify(query));
    return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex().slice(0, 16);
  });

export const writeCursor = (query: string, keys: readonly Key[]) =>
  Effect.orDie(Schema.encodeEffect(Cursor)({ query, keys }));

export const readCursor = (cursor: string, query: string, order: readonly Order[]) =>
  Schema.decodeEffect(Cursor)(cursor).pipe(
    Effect.filterOrFail((page) => page.query === query && page.keys.length === order.length),
    Effect.mapBoth({
      onSuccess: ({ keys }) => keys,
      onFailure: () =>
        new Refusal({
          code: "invalid",
          message: "The cursor belongs to another list. Use it with the same where and orderBy.",
        }),
    }),
  );

export interface Part {
  readonly text: string;
  readonly values: readonly Scalar[];
  /** Only what can still differ, because SQLite would sort by a value that all rows share. */
  readonly order: readonly Order[];
}

/**
 * What comes after the last row of a page, nearest first. SQLite would read every earlier row again
 * to answer this as one condition, but it can start each of these parts in the right place. Empty
 * values come first in ascending order and last in descending order.
 */
export function partsAfter(order: readonly Order[], keys: readonly Key[]): readonly Part[] {
  const parts: Part[] = [];
  for (const [index, { value, direction }] of [...order.entries()].reverse()) {
    const key = keys[index] ?? null;
    const same = order.slice(0, index);
    const equal = same.map((one, at) =>
      keys[at] == null ? `${one.value} IS NULL` : `${one.value} = ?`,
    );
    const values = keys.slice(0, index).flatMap((one) => one ?? []);
    const add = (condition: string, bound: readonly Scalar[], from: number) =>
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
      // The last one is the ID, which is never empty.
      if (index < order.length - 1) add(`${value} IS NULL`, [], index + 1);
    }
  }
  return parts;
}
