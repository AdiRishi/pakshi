import { Database } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { Collections } from "../../schema/collections.ts";
import { identifier } from "../../schema/text.ts";
import { isForRecords } from "../find.ts";

/** The forms that somebody sent something with, and nobody has dealt with it yet. */
export const countNew = Effect.fn("records.count_new")(function* () {
  const { sql, batch } = yield* Database;
  const forms = [...(yield* (yield* Collections).all).values()].filter(
    (collection) => collection.definition.made === "form" && isForRecords(collection),
  );
  if (!forms.length) return [];
  const counted = yield* batch(
    forms.map(({ table }) =>
      sql.unsafe<{ count: number; newest: number | null }>(
        `SELECT count(*) AS count, max(created_at) AS newest FROM ${identifier(table)}
          WHERE handled_at IS NULL AND deleted_at IS NULL`,
      ),
    ),
  ).pipe(Effect.catchTag("RuleBroken", Effect.die));
  return forms.flatMap(({ name }, index) => {
    const { count = 0, newest = null } = counted[index]?.[0] ?? {};
    return count ? [{ collection: name, count, newest }] : [];
  });
});
