import { Call, Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Collections } from "../schema/collections.ts";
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
  return entries.map(({ collection: name, languages }, entry): Published => {
    const draftOf = new Map(found.get(entry)?.map(({ language, draft }) => [language, draft]));
    const kept = asDraft(draftOf, languages);
    const collection = collections.get(name);
    const online = languages.reduce((draft, language) => {
      const version = draftOf.get(language);
      return collection && version
        ? withLanguageOf(collection, draft, version, { language, languages: known })
        : draft;
    }, kept);
    return { kept, online };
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
