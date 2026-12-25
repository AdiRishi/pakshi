import type { Json } from "@repo/definition";
import { textOf } from "@repo/fields";
import { Call, Database, Refusal } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { chooseAddresses, withSlugs } from "../publishing/addresses.ts";
import type { Draft } from "../publishing/draft.ts";
import { finished } from "../publishing/finished.ts";
import { writeSeo } from "../publishing/publish.ts";
import { pathOf } from "../reading/pages.ts";
import { slugsInPath } from "../reading/rows.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";
import { divide } from "../writing/saving.ts";

/** One language of a draft, as the collection's table would have it after publishing. */
const Row = Schema.StructWithRest(Schema.Struct({ language: Schema.String }), [
  Schema.Record(Schema.String, Schema.Json),
]);
export const PreviewRows = Schema.fromJsonString(Schema.Array(Row));
export const writeRows = Schema.encodeSync(PreviewRows);
export type PreviewRow = typeof Row.Type;

/** Every language in which the draft is finished. The site's code can't show an unfinished one. */
export const rowsOfDraft = Effect.fnUntraced(function* (
  collection: Collection,
  id: string,
  draft: Draft,
) {
  const { sql } = yield* Database;
  const { languages } = (yield* Call).release.definition;
  const ready = yield* Effect.forEach(languages, (language) =>
    finished(collection, draft, [language]).pipe(
      Effect.map((values) => [...values]),
      Effect.catchTag("Refusal", () => Effect.succeed([])),
    ),
  );
  const values = new Map(ready.flat());
  const addresses = yield* chooseAddresses(collection, [{ id, values }]);
  const live = yield* sql.unsafe<{ language: string; published_at: number }>(
    `SELECT language, published_at FROM ${identifier(collection.table)} WHERE id = ?`,
    [id],
  );
  const now = yield* Clock.currentTimeMillis;
  return [...values].map(([language, stored]): PreviewRow => {
    const shown = withSlugs(collection, id, stored, language, addresses);
    const { columns, more } = divide(collection.fields.values(), shown);
    return {
      ...Object.fromEntries(columns),
      id,
      language,
      published_at: live.find((one) => one.language === language)?.published_at ?? now,
      seo: writeSeo(draft.seo[language] ?? {}),
      more: more ?? "{}",
    };
  });
});

/** The page of the entry, such as "/fr/news/budget-2027". */
export function pathOfRow(collection: Collection, row: PreviewRow) {
  const slugs = slugsInPath(collection).map((name) => {
    const { key = "" } = collection.fields.get(name) ?? {};
    const value: Json = row[key] ?? null;
    return textOf(value) || textOf(row.id);
  });
  return pathOf(collection, [row.language, ...slugs]);
}

/**
 * The collection as this browser sees it: with the rows of the draft in the place of the published
 * ones. `browser` is a hash that Pakshi made, and the rest comes out of the table.
 */
export function withDraft(collection: Collection, browser: string): Collection {
  const columns = [
    "id",
    "language",
    "published_at",
    "seo",
    "more",
    ...[...collection.fields.values()].flatMap(({ key, place }) =>
      place === "column" ? [key] : [],
    ),
  ];
  const drafts = `pakshi_previews p, json_each(p.rows) d WHERE p.browser = ${literal(browser)}`;
  return {
    ...collection,
    source: `(SELECT ${columns.map((column) => `t.${identifier(column)}`).join(", ")}
        FROM ${identifier(collection.table)} t
        WHERE NOT EXISTS (SELECT 1 FROM ${drafts}
          AND p.entry = t.id AND d.value ->> '$.language' = t.language)
      UNION ALL SELECT ${columns.map((column) => `d.value ->> ${literal(`$."${column}"`)}`).join(", ")}
        FROM ${drafts})`,
    isPreview: true,
  };
}

/** What only an entry with a page of its own can have. */
export const needsPage = Effect.fnUntraced(function* ({ name, definition }: Collection) {
  if (isContent(definition) && definition.path !== undefined) return;
  return yield* new Refusal({
    code: "invalid",
    message: "These entries have no page of their own, so there is nothing to preview.",
    fix: `Add path to ${name}.`,
    words: {
      en: "This has no page of its own, so there is nothing to show.",
      fr: "Ceci n'a pas de page à soi, il n'y a donc rien à montrer.",
    },
    collection: name,
  });
});
