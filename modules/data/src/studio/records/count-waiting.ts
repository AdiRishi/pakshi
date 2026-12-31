import { permissionOn } from "@repo/definition";
import { Call, Database, mayDo, mayWork, mostCounted, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { waitingIn } from "../../conditions/waiting.ts";
import { staffSelection } from "../../reading/scope.ts";
import { Collections } from "../../schema/collections.ts";
import { identifier } from "../../schema/text.ts";
import { isModerated } from "../../writing/moderation.ts";
import { isForRecords } from "../find.ts";

const readCount = rowsOf(
  Schema.Struct({
    count: Schema.Int,
    oldest: Schema.NullOr(Schema.Int),
    newest: Schema.NullOr(Schema.Int),
  }),
);

/** The records that whoever asks may approve, and that nobody has read yet. */
export const countForReview = Effect.fnUntraced(function* () {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const counted = yield* Effect.forEach(
    [...(yield* Collections.all).values()].filter(
      (collection) =>
        isModerated(collection) && mayDo(staff, permissionOn(collection.name, "publish")),
    ),
    Effect.fnUntraced(function* (collection) {
      const [found] = yield* readCount(sql`SELECT count(*) AS count, min(since) AS oldest,
        max(since) AS newest FROM (SELECT since FROM pakshi_moderated
          WHERE collection = ${collection.name} AND state = 'waiting'
          ORDER BY since LIMIT ${mostCounted})`);
      return found?.count ? [{ collection, ...found }] : [];
    }),
  );
  return counted.flat();
});

/** The records in which something waits for whoever asks. */
export const countWaiting = Effect.fnUntraced(function* () {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const counted = yield* Effect.forEach(
    (yield* Collections.all).values(),
    Effect.fnUntraced(function* (collection) {
      if (
        !isForRecords(collection) ||
        !mayWork(staff, permissionOn(collection.name, "edit"), collection.staffScope?.directory)
      )
        return [];
      const table = identifier(collection.table);
      const condition = waitingIn(collection, table);
      if (condition === undefined) return [];
      const access = staffSelection(collection, table, staff, "edit");
      const [found] = yield* readCount(
        sql.unsafe(
          `SELECT count(*) AS count, min(created_at) AS oldest, max(created_at) AS newest FROM (
            SELECT created_at FROM ${table} WHERE (${condition}) AND ${access.text}
              ORDER BY created_at DESC LIMIT ${mostCounted})`,
          access.values,
        ),
      );
      if (!found?.count) return [];
      // It counts from the newest, so of more than that it doesn't know the oldest.
      return [{ collection, ...found, oldest: found.count < mostCounted ? found.oldest : null }];
    }),
  );
  return counted.flat();
});
