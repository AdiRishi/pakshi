import type { Database } from "@pakshi/runtime";
import { runningDefinition, writtenAs } from "@repo/collections";
import { eq } from "drizzle-orm";
import * as Effect from "effect/Effect";

import { openStored, storedFields, type Live, type LiveTables } from "./tables.js";

/**
 * Opens the stored collections, with the fields that this release hides. Preparing a release also
 * saves its definitions, and it may never go live. So this release's own definitions come first.
 */
export function openStorage({ db, run }: Database["Service"], tables: LiveTables) {
  const read = Effect.fnUntraced(function* (collection?: string) {
    const rows = yield* run(
      db
        .select()
        .from(storedFields)
        .where(collection === undefined ? undefined : eq(storedFields.collection, collection)),
    );
    const opened: Live[] = [];
    for (const [name, stored] of Map.groupBy(rows, (row) => row.collection)) {
      const own = writtenAs(new Map(), tables.get(name));
      const fields = stored.map(({ key, definition }) => ({
        key,
        definition: runningDefinition(definition, own.get(key)),
      }));
      const live = openStored(name, fields);
      if (live) opened.push(live);
    }
    return opened;
  });
  return {
    all: read(),
    /** Nothing if the collection has never stored a field. */
    find: (collection: string) => Effect.map(read(collection), ([found]) => found),
  };
}
export type Storage = ReturnType<typeof openStorage>;
