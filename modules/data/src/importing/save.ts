import { Database } from "@repo/runtime";
import * as Effect from "effect/Effect";

import type { ImportedEntry, ImportInput } from "../contract/importing.ts";
import { emptyDraft, findEntry, storeDraft, writeInto, type Draft } from "../publishing/draft.ts";
import { publish } from "../publishing/publish.ts";
import { findCollection } from "../schema/collections.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { keepOldPaths } from "./old-paths.ts";
import { saveRecord } from "./records.ts";
import { findImported } from "./standing.ts";

/** The whole entry as a draft. What an earlier import wrote and isn't there any more is gone. */
export const draftOf = Effect.fnUntraced(function* (
  collection: Collection,
  { languages }: ImportedEntry,
) {
  let draft: Draft = emptyDraft;
  for (const { language, values, seo } of languages) {
    const { title, description } = seo;
    draft = yield* writeInto(collection, draft, {
      language,
      values,
      seo: {
        ...(title === null ? undefined : { title }),
        ...(description === null ? undefined : { description }),
      },
    });
  }
  return draft;
});

export const saveImported = Effect.fn("data.saveImported")(function* ({
  collection: name,
  entry,
  source,
}: ImportInput<"import.save">) {
  const { sql } = yield* Database;
  const collection = yield* findCollection(name);
  const named = { collection: name, id: entry.id };
  const known = yield* findImported(named);
  if (!isContent(collection.definition)) {
    yield* saveRecord(collection, entry, source, known !== undefined);
    return null;
  }
  const before = known ? yield* findEntry(named) : undefined;
  const draft = yield* draftOf(collection, entry);
  yield* storeDraft(collection, entry.id, draft, before?.revision ?? null, before?.live, [
    sql`INSERT INTO pakshi_imported (collection, entry, source, saved_at)
      SELECT collection, id, ${source}, updated_at FROM pakshi_entries
      WHERE collection = ${name} AND id = ${entry.id}
      ON CONFLICT DO UPDATE SET source = excluded.source, saved_at = excluded.saved_at`,
    ...(yield* keepOldPaths(name, entry)),
  ]);
  return null;
});

export const publishImported = Effect.fn("data.publishImported")(function* ({
  publishedAt,
  ...entry
}: ImportInput<"import.publish">) {
  yield* findImported(entry);
  const { revision } = yield* findEntry(entry);
  yield* publish({ ...entry, revision, imported: { publishedAt } });
  return null;
});
