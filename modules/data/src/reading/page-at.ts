import type { FieldDefinition, SiteDefinition } from "@repo/definition";
import { oldPathOf, withoutQuery } from "@repo/definition/values";
import { Call, Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Collections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { pathOf } from "./pages.ts";
import { Addresses, addressesOf, slugsInPath } from "./rows.ts";

const readPages = rowsOf(
  Schema.Struct({
    collection: Schema.String,
    id: Schema.String,
    language: Schema.String,
    path: Schema.String,
  }),
);
const readAddresses = rowsOf(Schema.Struct({ addresses: Addresses }));

const escape = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

/** The slug of a page below another one begins with those above it. */
const partOf = (field: FieldDefinition | undefined) =>
  field?.kind === "slug" && field.under !== undefined ? "(.+)" : "([^/]+)";

/** Gives a function that says what to look for at an address in each of these collections. */
function wantedIn(collections: readonly Collection[], languages: SiteDefinition["languages"]) {
  const withPages = collections.flatMap((collection) => {
    const { definition, fields } = collection;
    if (definition.path === undefined) return [];
    const parts = definition.path.split(/\$(\w+)/u);
    const pattern = parts
      .map((part, at) => (at % 2 ? partOf(fields.get(part)?.field) : escape(part)))
      .join("");
    const names = parts.filter((_, at) => at % 2);
    return [{ collection, names, pattern: new RegExp(`^${pattern}$`, "iu") }];
  });
  return (path: string) =>
    withPages.flatMap(({ collection, names, pattern }) => {
      const { name, fields } = collection;
      const found = pattern.exec(withoutQuery(path));
      if (!found) return [];
      const values = new Map(names.map((one, at) => [one, found[at + 1] ?? ""] as const));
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
}

type Wanted = ReturnType<ReturnType<typeof wantedIn>>[number] & { readonly path: string };

const findFirst = Effect.fnUntraced(function* (wanted: readonly Wanted[]) {
  const single = wanted.find(({ key }) => !key);
  if (single)
    return {
      collection: single.name,
      id: single.name,
      language: single.language,
      path: single.path,
    };
  if (!wanted.length) return undefined;
  const { sql } = yield* Database;
  const [page] = yield* readPages(sql`
    WITH wanted AS (SELECT value ->> 'name' AS name, value ->> 'key' AS key,
        value ->> 'slug' AS slug, value ->> 'language' AS language, value ->> 'isId' AS is_id,
        value ->> 'path' AS path
      FROM json_each(${JSON.stringify(wanted)}))
    SELECT a.collection, a.entry AS id, w.language, w.path FROM wanted w JOIN pakshi_addresses a
      ON a.collection = w.name AND a.key = w.key AND a.slug = w.slug
        AND a.language IN ('', w.language)
    UNION ALL
    SELECT e.collection, e.id, w.language, w.path FROM wanted w JOIN pakshi_entries e
      ON e.collection = w.name AND lower(e.id) = w.slug
    WHERE w.is_id LIMIT 1`);
  return page;
});

/**
 * The entry whose page has this address, or had it before. It may not be online. The path is one of
 * `oldPathOf`, so its capitals don't count, and Pakshi writes no slug with one.
 */
export const findPageAt = Effect.fnUntraced(function* (path: string) {
  const { languages } = (yield* Call).release.definition;
  const all = [...(yield* (yield* Collections).all).values()];
  return yield* findFirst(wantedIn(all, languages)(path).map((one) => ({ ...one, path })));
});

/** A page of another collection that has the address of one of these entries, or had it before. */
export const findMeeting = Effect.fnUntraced(function* (
  collection: Collection,
  ids: readonly string[],
) {
  const { sql } = yield* Database;
  const { languages } = (yield* Call).release.definition;
  const others = [...(yield* (yield* Collections).all).values()].filter(
    ({ name, definition }) => name !== collection.name && definition.path !== undefined,
  );
  if (collection.definition.path === undefined || !others.length) return undefined;
  const rows = yield* readAddresses(
    sql.unsafe(
      `SELECT ${addressesOf(collection, "e")} AS addresses
        FROM (SELECT value AS id FROM json_each(?)) e`,
      [JSON.stringify(ids)],
    ),
  );
  const paths = rows.flatMap(({ addresses }) =>
    addresses
      .filter(([language]) => languages.includes(language))
      .map((address) => pathOf(collection, address)),
  );
  const wantedAt = wantedIn(others, languages);
  return yield* findFirst(
    paths.flatMap((path) => wantedAt(oldPathOf(path)).map((one) => ({ ...one, path }))),
  );
});
