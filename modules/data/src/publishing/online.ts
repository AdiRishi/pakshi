import { isSameEverywhere } from "@repo/definition";
import { textOf } from "@repo/fields";
import { Call, Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { columnsOf, readSaved, valuesIn as valuesOfRow } from "../reading/rows.ts";
import { Collections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { Draft, emptyDraft, type EntryName } from "./draft.ts";
import { withLanguageOf } from "./values-in.ts";

const DraftText = Schema.fromJsonString(Draft);

interface OnlineIn extends EntryName {
  readonly languages: readonly string[];
}

/** Stands for what all languages share. */
const shared = "";
const Version = Schema.Struct({ entry: Schema.Int, language: Schema.String, draft: DraftText });
const readVersions = rowsOf(Version);

export const publishedRows = Effect.fnUntraced(function* (
  collection: Collection,
  ids: readonly string[],
) {
  const { sql } = yield* Database;
  return yield* readSaved(
    sql.unsafe(
      `SELECT ${columnsOf(collection, "e", true, () => false)} FROM ${identifier(collection.table)} e
            WHERE e.id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(ids)],
    ),
  );
});

/** What visitors read of these entries, with one query for each collection. */
const readSeen = Effect.fnUntraced(function* (
  entries: readonly OnlineIn[],
  collections: ReadonlyMap<string, Collection>,
) {
  const keyOf = ({ collection, id }: EntryName, language: string) =>
    JSON.stringify([collection, id, language]);
  const found = yield* Effect.forEach(
    Map.groupBy(entries, ({ collection }) => collection),
    Effect.fnUntraced(function* ([name, those]) {
      const collection = collections.get(name);
      if (!collection || isSameEverywhere(collection.definition)) return [];
      const ids = those.map(({ id }) => id);
      const rows = yield* publishedRows(collection, ids);
      return rows.map((row) => {
        const entry = { collection: name, id: textOf(row["id"] ?? null) };
        return [
          keyOf(entry, textOf(row["language"] ?? null)),
          valuesOfRow(collection, row),
        ] as const;
      });
    }),
  );
  const seen = new Map(found.flat());
  return (entry: EntryName, language: string) => seen.get(keyOf(entry, language));
});

interface Published {
  /** As the versions have it. What Pakshi compares a draft with was made from this. */
  readonly kept: Draft;
  /** What visitors see, where each field is kept now, also if it got languages or lost them since. */
  readonly online: Draft;
}

const readAllPublished = Effect.fnUntraced(function* (entries: readonly OnlineIn[]) {
  if (!entries.length) return [];
  const { sql } = yield* Database;
  const wanted = entries.flatMap(({ collection, id, languages }, entry) =>
    [shared, ...languages].map((language) => ({ entry, collection, id, language })),
  );
  const versions =
    yield* readVersions(sql`SELECT w.value ->> 'entry' AS entry, w.value ->> 'language' AS language,
        v.draft
      FROM json_each(${JSON.stringify(wanted)}) w CROSS JOIN pakshi_versions v
      ON v.collection = w.value ->> 'collection' AND v.entry = w.value ->> 'id' AND v.number = (
        SELECT max(number) FROM pakshi_versions o
        WHERE o.collection = w.value ->> 'collection' AND o.entry = w.value ->> 'id'
          AND o.published_at IS NOT NULL
          AND (w.value ->> 'language' = ${shared} OR EXISTS (
            SELECT 1 FROM json_each(o.languages) p WHERE p.value = w.value ->> 'language')))`);
  const found = Map.groupBy(versions, ({ entry }) => entry);
  const collections = yield* Collections.all;
  const { languages: known } = (yield* Call).release.definition;
  const seenIn = yield* readSeen(entries, collections);
  return entries.map(({ collection: name, id, languages }, entry): Published => {
    const draftOf = new Map(found.get(entry)?.map(({ language, draft }) => [language, draft]));
    const kept = asDraft(draftOf, languages);
    const collection = collections.get(name);
    const online = languages.reduce((draft, language) => {
      const version = draftOf.get(language);
      return collection && version
        ? withLanguageOf(collection, draft, version, {
            language,
            languages: known,
            seen: seenIn({ collection: name, id }, language),
          })
        : draft;
    }, kept);
    // Putting a value in its place can write it for others too, and their drafts are nobody's to touch.
    return { kept, online: onlyIn(languages, online) };
  });
});

/**
 * What visitors see now of some entries, in their order, each as a draft. Each language is as it was
 * when it last went online, and what all of them share goes online with any of them.
 */
export const readAllOnline = (entries: readonly OnlineIn[]) =>
  Effect.map(readAllPublished(entries), (all) => all.map(({ online }) => online));

/** The same for one entry, with the text as it was kept. */
export const readPublished = (name: EntryName, languages: readonly string[]) =>
  Effect.map(
    readAllPublished([{ ...name, languages }]),
    ([published]) => published ?? { kept: emptyDraft, online: emptyDraft },
  );

export const readOnline = (name: EntryName, languages: readonly string[]) =>
  Effect.map(readPublished(name, languages), ({ online }) => online);

const asDraft = (draftOf: ReadonlyMap<string, Draft>, languages: readonly string[]): Draft => ({
  shared: draftOf.get(shared)?.shared ?? {},
  languages: Object.fromEntries(
    languages.map((language) => [language, draftOf.get(language)?.languages[language] ?? {}]),
  ),
  seo: Object.fromEntries(
    languages.map((language) => [language, draftOf.get(language)?.seo[language] ?? {}]),
  ),
});

/** A draft with only these languages. */
export const onlyIn = (languages: readonly string[], { shared, ...draft }: Draft): Draft => {
  const pick = <Value>(all: { readonly [language: string]: Value }) =>
    Object.fromEntries(Object.entries(all).filter(([language]) => languages.includes(language)));
  return { shared, languages: pick(draft.languages), seo: pick(draft.seo) };
};
