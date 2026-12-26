import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Draft, emptyDraft, type EntryName } from "./draft.ts";

const DraftText = Schema.fromJsonString(Draft);

interface OnlineIn extends EntryName {
  readonly languages: readonly string[];
}

/** Stands for what all languages share. */
const shared = "";
const Version = Schema.Struct({ entry: Schema.Int, language: Schema.String, draft: DraftText });

/**
 * What visitors see now of some entries, in their order, each as a draft. Each language is as it was
 * when it last went online, and what all of them share goes online with any of them.
 */
export const readAllOnline = Effect.fnUntraced(function* (entries: readonly OnlineIn[]) {
  if (!entries.length) return [];
  const { sql } = yield* Database;
  const wanted = entries.flatMap(({ collection, id, languages }, entry) =>
    [shared, ...languages].map((language) => ({ entry, collection, id, language })),
  );
  const versions = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Version,
    execute: () => sql`SELECT w.value ->> 'entry' AS entry, w.value ->> 'language' AS language,
        v.draft
      FROM json_each(${JSON.stringify(wanted)}) w CROSS JOIN pakshi_versions v
      ON v.collection = w.value ->> 'collection' AND v.entry = w.value ->> 'id' AND v.number = (
        SELECT max(number) FROM pakshi_versions o
        WHERE o.collection = w.value ->> 'collection' AND o.entry = w.value ->> 'id'
          AND o.published_at IS NOT NULL
          AND (w.value ->> 'language' = ${shared} OR EXISTS (
            SELECT 1 FROM json_each(o.languages) p WHERE p.value = w.value ->> 'language')))`,
  })().pipe(Effect.catchTag("SchemaError", Effect.die));
  const found = Map.groupBy(versions, ({ entry }) => entry);
  return entries.map(({ languages }, entry) => asDraft(found.get(entry) ?? [], languages));
});

/** The same for one entry. */
export const readOnline = (name: EntryName, languages: readonly string[]) =>
  Effect.map(readAllOnline([{ ...name, languages }]), ([online]) => online ?? emptyDraft);

function asDraft(versions: readonly (typeof Version.Type)[], languages: readonly string[]) {
  const draftOf = new Map(versions.map(({ language, draft }) => [language, draft]));
  return {
    shared: draftOf.get(shared)?.shared ?? {},
    languages: Object.fromEntries(
      languages.map((language) => [language, draftOf.get(language)?.languages[language] ?? {}]),
    ),
    seo: Object.fromEntries(
      languages.map((language) => [language, draftOf.get(language)?.seo[language] ?? {}]),
    ),
  } satisfies Draft;
}

/** A draft with only these languages. */
export const onlyIn = (languages: readonly string[], { shared, ...draft }: Draft): Draft => {
  const pick = <Value>(all: { readonly [language: string]: Value }) =>
    Object.fromEntries(Object.entries(all).filter(([language]) => languages.includes(language)));
  return { shared, languages: pick(draft.languages), seo: pick(draft.seo) };
};
