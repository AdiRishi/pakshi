import { Database, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { findContent, type EntryName } from "./draft.ts";

/** Makes a deleted entry a draft again. Its addresses are still its own. */
export const bringBackEntry = Effect.fn("data.bringBackEntry")(function* (entry: EntryName) {
  const { sql } = yield* Database;
  const { name } = yield* findContent(entry.collection);
  const now = yield* Clock.currentTimeMillis;
  const [found] = yield* sql`UPDATE pakshi_entries SET deleted_at = NULL, live = '{}',
      changed = '[]', rewritten = '[]', publish_languages = NULL, revision = ${crypto.randomUUID()},
      updated_at = ${now}
    WHERE collection = ${name} AND id = ${entry.id} AND deleted_at IS NOT NULL RETURNING id`;
  if (!found)
    return yield* staffRefusal(
      "not_found",
      {
        en: "This was deleted more than 30 days ago, or it is back already.",
        fr: "La suppression date de plus de 30 jours, ou c'est déjà rétabli.",
      },
      { collection: name },
    );
});
