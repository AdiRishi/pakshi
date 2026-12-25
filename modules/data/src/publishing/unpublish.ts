import { Database } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { PublishedChanges } from "../published-changes.ts";
import { identifier } from "../schema/text.ts";
import { findContent, findEntry, type EntryName } from "./draft.ts";

/** Takes an entry off the site in some languages. Its draft stays, and so do its addresses. */
export const unpublish = Effect.fn("data.unpublish")(function* (
  input: EntryName & { readonly languages: readonly string[] },
) {
  const { sql, batch } = yield* Database;
  const collection = yield* findContent(input.collection);
  yield* findEntry(input);
  yield* batch([
    sql.unsafe<object>(
      `DELETE FROM ${identifier(collection.table)}
        WHERE id = ? AND language IN (SELECT value FROM json_each(?))`,
      [input.id, JSON.stringify(input.languages)],
    ),
    ...(yield* (yield* PublishedChanges)(
      sql`SELECT ${collection.name} AS collection, ${input.id} AS id`,
    )),
  ]);
});
