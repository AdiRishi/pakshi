import type { FieldDefinition } from "@repo/definition";
import { withoutQuery } from "@repo/definition/values";
import { Call, Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Collections } from "../schema/collections.ts";
import { slugsInPath } from "./rows.ts";

const readPages = rowsOf(
  Schema.Struct({ collection: Schema.String, id: Schema.String, language: Schema.String }),
);

const escape = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

/** The slug of a page below another one begins with those above it. */
const partOf = (field: FieldDefinition | undefined) =>
  field?.kind === "slug" && field.under !== undefined ? "(.+)" : "([^/]+)";

/**
 * The entry whose page has this address, or had it before. It may not be online. The path is one of
 * `oldPathOf`, so its capitals don't count, and Pakshi writes no slug with one.
 */
export const findPageAt = Effect.fnUntraced(function* (path: string) {
  const { sql } = yield* Database;
  const { languages } = (yield* Call).release.definition;
  const wanted = [...(yield* (yield* Collections).all).values()].flatMap((collection) => {
    const { name, definition, fields } = collection;
    if (definition.path === undefined) return [];
    const parts = definition.path.split(/\$(\w+)/u);
    const found = new RegExp(
      `^${parts.map((part, at) => (at % 2 ? partOf(fields.get(part)?.field) : escape(part))).join("")}$`,
      "iu",
    ).exec(withoutQuery(path));
    if (!found) return [];
    const values = new Map(
      parts.filter((_, at) => at % 2).map((part, at) => [part, found[at + 1] ?? ""] as const),
    );
    const written = values.get("language") ?? languages[0];
    const language = languages.find((one) => one.toLowerCase() === written.toLowerCase());
    if (language === undefined) return [];
    const slugs = slugsInPath(collection);
    if (!slugs.length) return [{ name, key: "", language, slug: "" }];
    return slugs.map((one) => ({
      name,
      key: one === "id" ? "id" : (fields.get(one)?.key ?? ""),
      isId: one === "id",
      language,
      slug: values.get(one) ?? "",
    }));
  });
  const single = wanted.find(({ key }) => !key);
  if (single) return { collection: single.name, id: single.name, language: single.language };
  if (!wanted.length) return undefined;
  const [page] = yield* readPages(sql`
    WITH wanted AS (SELECT value ->> 'name' AS name, value ->> 'key' AS key,
        value ->> 'slug' AS slug, value ->> 'language' AS language, value ->> 'isId' AS is_id
      FROM json_each(${JSON.stringify(wanted)}))
    SELECT a.collection, a.entry AS id, w.language FROM wanted w JOIN pakshi_addresses a
      ON a.collection = w.name AND a.key = w.key AND a.slug = w.slug
        AND a.language IN ('', w.language)
    UNION ALL
    SELECT e.collection, e.id, w.language FROM wanted w JOIN pakshi_entries e
      ON e.collection = w.name AND lower(e.id) = w.slug
    WHERE w.is_id LIMIT 1`);
  return page;
});
