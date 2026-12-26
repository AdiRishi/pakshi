import { permissionOn } from "@repo/definition";
import { Call, Database, mayDo, mostCounted, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { waitingIn } from "../../conditions/waiting.ts";
import { Collections } from "../../schema/collections.ts";
import { identifier } from "../../schema/text.ts";
import { isForRecords } from "../find.ts";

const readCount = rowsOf(
  Schema.Struct({
    count: Schema.Int,
    oldest: Schema.NullOr(Schema.Int),
    newest: Schema.NullOr(Schema.Int),
  }),
);

/** The records in which something waits for whoever asks. */
export const countWaiting = Effect.fnUntraced(function* () {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const counted = yield* Effect.forEach(
    (yield* (yield* Collections).all).values(),
    Effect.fnUntraced(function* (collection) {
      if (!isForRecords(collection) || !mayDo(staff, permissionOn(collection.name, "edit")))
        return [];
      const table = identifier(collection.table);
      const condition = waitingIn(collection, table);
      if (condition === undefined) return [];
      const [found] = yield* readCount(
        sql.unsafe(
          `SELECT count(*) AS count, min(created_at) AS oldest, max(created_at) AS newest FROM (
            SELECT created_at FROM ${table} WHERE ${condition}
              ORDER BY created_at DESC LIMIT ${mostCounted})`,
        ),
      );
      if (!found?.count) return [];
      // It counts from the newest, so of more than that it doesn't know the oldest.
      return [{ collection, ...found, oldest: found.count < mostCounted ? found.oldest : null }];
    }),
  );
  return counted.flat();
});
