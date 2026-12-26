import { permissionOn } from "@repo/definition";
import { Call, Database, mayDo, mostCounted } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { waitingIn } from "../../conditions/waiting.ts";
import { Collections } from "../../schema/collections.ts";
import { identifier } from "../../schema/text.ts";
import { isForRecords } from "../find.ts";

/** The records in which something waits for whoever asks. */
export const countWaiting = Effect.fnUntraced(function* () {
  const { sql, batch } = yield* Database;
  const { staff } = yield* Call;
  const all = [...(yield* (yield* Collections).all).values()].flatMap((collection) => {
    const table = identifier(collection.table);
    const isTheirs = mayDo(staff, permissionOn(collection.name, "edit"));
    const condition =
      isTheirs && isForRecords(collection) ? waitingIn(collection, table) : undefined;
    return condition === undefined ? [] : [{ collection, table, condition }];
  });
  if (!all.length) return [];
  const counted = yield* batch(
    all.map(({ table, condition }) =>
      sql.unsafe<{ count: number; oldest: number | null; newest: number | null }>(
        `SELECT count(*) AS count, min(created_at) AS oldest, max(created_at) AS newest FROM (
          SELECT created_at FROM ${table} WHERE ${condition} ORDER BY created_at DESC LIMIT ${mostCounted})`,
      ),
    ),
  ).pipe(Effect.catchTag("RuleBroken", Effect.die));
  return all.flatMap(({ collection }, index) => {
    const { count = 0, oldest = null, newest = null } = counted[index]?.[0] ?? {};
    // It counts from the newest, so of more than that it doesn't know the oldest.
    return count
      ? [{ collection, count, oldest: count < mostCounted ? oldest : null, newest }]
      : [];
  });
});
