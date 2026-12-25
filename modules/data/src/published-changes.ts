import { Call, Database } from "@repo/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import type { SiteCollections } from "./schema/collections.ts";
import { isContent } from "./schema/layout.ts";

/** Selects entries by their `collection` and `id`. */
export type EntryNames = Statement<{ readonly collection: string; readonly id: string }>;

/**
 * What another module saves together with a change of what visitors can read. These entries were
 * published, taken off the site or deleted. The search module answers. It is here because that
 * module reads the entries through this one.
 */
export const PublishedChanges = Context.Reference<
  (entries: EntryNames) => Effect.Effect<readonly Statement<object>[], never, Call>
>("@repo/data/PublishedChanges", { defaultValue: () => () => Effect.succeed([]) });

/** For the entries that a batch deletes from these collections. `pakshi_touched` still has them. */
export const deletedEntries = Effect.fnUntraced(function* (
  collections: SiteCollections,
  names: readonly string[],
) {
  const content = [...collections.values()].filter(
    ({ name, definition }) => names.includes(name) && isContent(definition),
  );
  if (!content.length) return [];
  const { sql } = yield* Database;
  const changed = yield* PublishedChanges;
  return yield* changed(sql`SELECT collection, id FROM pakshi_touched WHERE change = 'deleted'
    AND collection IN (SELECT value FROM json_each(${JSON.stringify(content.map(({ name }) => name))}))`);
});
