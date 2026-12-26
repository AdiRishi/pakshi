import { Database, rowsOf, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { type RecordName, records } from "../contract/records.ts";
import { isPaidFor, wasPaidFor } from "../refusals.ts";

const readNames = rowsOf(Schema.Struct({ collection: Schema.String, id: Schema.String }));
/** What this transaction deletes, with all that goes along. */
const findRemoved = Effect.gen(function* () {
  const { sql } = yield* Database;
  return yield* readNames(sql`SELECT DISTINCT collection, id FROM pakshi_touched
    WHERE change = 'deleted'`);
});

export const tellRemoved = Effect.gen(function* () {
  const names = yield* findRemoved;
  if (names.length) yield* tell(records, "removed", { records: names });
});

const keyOf = ({ collection, id }: RecordName) => `${collection} ${id}`;

/**
 * Until when others need these records, in milliseconds since 1970: `Infinity` while that has no end,
 * and 0 if nobody ever needed it.
 */
export const neededUntil = Effect.fnUntraced(function* (names: readonly RecordName[]) {
  const latest = new Map<string, number>();
  if (names.length)
    for (const one of (yield* tell(records, "needed", { records: names })).flat())
      latest.set(keyOf(one), Math.max(latest.get(keyOf(one)) ?? 0, one.until ?? Infinity));
  return (name: RecordName) => latest.get(keyOf(name)) ?? 0;
});

/**
 * What `retain` may not take, also among what would go with it. It comes before other modules hear of
 * the deletion, because that ends what they need.
 */
export const refuseNeeded = Effect.fnUntraced(function* (since: number) {
  const names = yield* findRemoved;
  const latest = Math.max(0, ...names.map(yield* neededUntil(names)));
  if (latest === Infinity) return yield* isPaidFor;
  if (latest >= since) return yield* wasPaidFor;
});
