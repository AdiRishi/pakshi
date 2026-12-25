import { Database } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { identifier } from "../schema/text.ts";
import { findContent, findEntry, type EntryName } from "./draft.ts";

/** Takes an entry off the site in some languages. Its draft stays, and so do its addresses. */
export const unpublish = Effect.fn("data.unpublish")(function* (
  input: EntryName & { readonly languages: readonly string[] },
) {
  const { sql } = yield* Database;
  const collection = yield* findContent(input.collection);
  yield* findEntry(input);
  yield* sql.unsafe(
    `DELETE FROM ${identifier(collection.table)}
      WHERE id = ? AND language IN (SELECT value FROM json_each(?))`,
    [input.id, JSON.stringify(input.languages)],
  );
});
