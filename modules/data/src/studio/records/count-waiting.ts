import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { waitingIn } from "../../conditions/waiting.ts";
import { Collections } from "../../schema/collections.ts";
import { identifier } from "../../schema/text.ts";
import { isForRecords } from "../find.ts";

/** Studio asks every minute, and an office that never marks anything has thousands. */
const most = 100;

/** The forms and records in which something waits for staff. */
export const countWaiting = Effect.fn("records.count_waiting")(function* () {
  const { sql, batch } = yield* Database;
  const all = [...(yield* (yield* Collections).all).values()].flatMap((collection) => {
    const table = identifier(collection.table);
    const condition = isForRecords(collection) ? waitingIn(collection, table) : undefined;
    return condition === undefined ? [] : [{ collection, table, condition }];
  });
  if (!all.length) return [];
  const counted = yield* batch(
    all.map(({ table, condition }) =>
      sql.unsafe<{ count: number; newest: number | null }>(
        `SELECT count(*) AS count, max(created_at) AS newest FROM (
          SELECT created_at FROM ${table} WHERE ${condition} ORDER BY created_at DESC LIMIT ${most})`,
      ),
    ),
  ).pipe(Effect.catchTag("RuleBroken", Effect.die));
  return all.flatMap(({ collection }, index) => {
    const { count = 0, newest = null } = counted[index]?.[0] ?? {};
    return count ? [{ collection, count, newest }] : [];
  });
});
