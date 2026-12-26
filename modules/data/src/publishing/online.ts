import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Draft, type EntryName } from "./draft.ts";

const DraftText = Schema.fromJsonString(Draft);

/**
 * What visitors see now, as a draft. Each language is as it was when it last went online, and what
 * all of them share goes online with any of them.
 */
export const readOnline = Effect.fnUntraced(function* (
  { collection, id }: EntryName,
  languages: readonly string[],
) {
  const { sql } = yield* Database;
  const shared = "";
  const versions = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ language: Schema.String, draft: DraftText }),
    execute: () => sql`SELECT l.value AS language, v.draft
      FROM json_each(${JSON.stringify([shared, ...languages])}) l CROSS JOIN pakshi_versions v
      ON v.collection = ${collection} AND v.entry = ${id} AND v.number = (
        SELECT max(number) FROM pakshi_versions o
        WHERE o.collection = ${collection} AND o.entry = ${id} AND o.published_at IS NOT NULL
          AND (l.value = ${shared} OR EXISTS (
            SELECT 1 FROM json_each(o.languages) p WHERE p.value = l.value)))`,
  })().pipe(Effect.catchTag("SchemaError", Effect.die));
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
});

/** A draft with only these languages. */
export const onlyIn = (languages: readonly string[], { shared, ...draft }: Draft): Draft => {
  const pick = <Value>(all: { readonly [language: string]: Value }) =>
    Object.fromEntries(Object.entries(all).filter(([language]) => languages.includes(language)));
  return { shared, languages: pick(draft.languages), seo: pick(draft.seo) };
};
