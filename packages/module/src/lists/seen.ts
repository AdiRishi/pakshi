import * as Effect from "effect/Effect";

import { hash } from "../secrets.ts";
import type { Order } from "./cursor.ts";

/**
 * What a list had when somebody read it: the moment, and a digest of everything on all of its pages.
 * An entry can come into a list without being new or changed, such as when somebody publishes it, so
 * the number and the time alone don't show that others are in it now.
 */
export interface Seen {
  readonly readAt: number;
  readonly digest: string;
}

/** What tells the rows of a list apart, as SQL. */
export const rowKey = (order: readonly Order[]) => `CAST(${order.at(-1)?.value ?? "NULL"} AS TEXT)`;

export const digestOf = (keys: readonly string[]) =>
  Effect.map(hash(...keys.toSorted()), (whole) => whole.slice(0, 24));

export const writeSeen = ({ readAt, digest }: Seen) => `${readAt}.${digest}`;
export function readSeen(text: string): Seen {
  const [readAt = "", digest = ""] = text.split(".");
  return { readAt: Number(readAt) || 0, digest };
}
