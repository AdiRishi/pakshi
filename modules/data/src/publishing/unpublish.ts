import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { PublishedChanges } from "../published-changes.ts";
import { orRefuse } from "../refusals.ts";
import { identifier } from "../schema/text.ts";
import { findContent, findEntry, languagesWith, type EntryName, unchanged } from "./draft.ts";

/** Takes an entry off the site in some languages. Its draft stays, and so do its addresses. */
export const unpublish = Effect.fn("data.unpublish")(function* (
  input: EntryName & {
    readonly languages: readonly string[];
    readonly revision?: string | undefined;
  },
) {
  const { sql, batch } = yield* Database;
  const collection = yield* findContent(input.collection);
  yield* findEntry(input);
  const languages = JSON.stringify(yield* languagesWith(collection, input.languages));
  const others = sql`NOT IN (SELECT value FROM json_each(${languages}))`;
  const isUnchanged = yield* unchanged;
  yield* batch([
    ...(input.revision === undefined ? [] : [isUnchanged(input, input.revision)]),
    sql.unsafe<object>(
      `DELETE FROM ${identifier(collection.table)}
        WHERE id = ? AND language IN (SELECT value FROM json_each(?))`,
      [input.id, languages],
    ),
    sql`UPDATE pakshi_entries SET
        live = (SELECT json_group_object(key, json(value)) FROM json_each(live) WHERE key ${others}),
        changed = (SELECT json_group_array(value) FROM json_each(changed) WHERE value ${others}),
        rewritten = (SELECT json_group_array(value) FROM json_each(rewritten) WHERE value ${others})
      WHERE collection = ${collection.name} AND id = ${input.id}`,
    ...(yield* (yield* PublishedChanges)(
      sql`SELECT ${collection.name} AS collection, ${input.id} AS id`,
    )),
  ]).pipe(Effect.catchTag("RuleBroken", orRefuse));
});
