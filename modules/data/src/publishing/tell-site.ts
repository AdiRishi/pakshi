import { isTranslated } from "@repo/definition";
import { ownerOf } from "@repo/definition/wire";
import { textOf } from "@repo/fields";
import { Database, Events, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { valueOf } from "../conditions/sql.ts";
import { present } from "../reading/present.ts";
import { slugsInPath, type SavedRow } from "../reading/rows.ts";
import type { Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import type { divide } from "../writing/saving.ts";

interface PublishedRow {
  readonly language: string;
  readonly columns: ReturnType<typeof divide>["columns"];
  readonly more: string;
  readonly seo: string;
}

const readLanguages = rowsOf(Schema.Struct({ language: Schema.String }));
const readThere = rowsOf(
  Schema.Struct({
    language: Schema.String,
    published_at: Schema.Int,
    address: Schema.fromJsonString(Schema.Array(Schema.String)),
  }),
);

/**
 * One `content.published` for each language, with the entry as it will be. A new one was never
 * online, so there is nothing to look up.
 */
export const tellSite = Effect.fnUntraced(function* (
  collection: Collection,
  id: string,
  rows: readonly PublishedRow[],
  {
    now,
    isNew,
    publishedAt,
  }: { readonly now: number; readonly isNew: boolean; readonly publishedAt: number | null },
) {
  const { sql } = yield* Database;
  const events = yield* Events;
  const { name } = collection;
  const { extension, name: ownName } = ownerOf(collection.name);
  const slugs = slugsInPath(collection);
  const names = slugs.map((slug) => `, ${valueOf(collection, slug, "e")}`).join("");
  const there = isNew
    ? []
    : yield* readThere(
        sql.unsafe(
          `SELECT e.language, e.published_at, json_array(e.language${names}) AS address
          FROM ${identifier(collection.table)} e WHERE e.id = ?`,
          [id],
        ),
      );
  const before = isNew
    ? []
    : yield* readLanguages(sql`SELECT DISTINCT value AS language
        FROM pakshi_versions, json_each(pakshi_versions.languages)
        WHERE collection = ${name} AND entry = ${id}`);

  const own = rows.map(({ language, columns, more }): readonly string[] => {
    const known = new Map([...columns, ...Object.entries(parseMore(more))]);
    const slugOf = (slug: string) => textOf(known.get(collection.fields.get(slug)?.key ?? ""));
    return [language, ...slugs.map((slug) => slugOf(slug) || id)];
  });
  const isShared = slugs.map((slug) => {
    const field = collection.fields.get(slug)?.field;
    return field !== undefined && !isTranslated(field);
  });
  const others = there
    .filter(({ language }) => !rows.some((row) => row.language === language))
    .map(({ address }) =>
      address.map((part, index) => (isShared[index - 1] ? (own[0]?.[index] ?? part) : part)),
    );

  const statements = yield* Effect.forEach(
    rows,
    Effect.fnUntraced(function* ({ language, columns, more, seo }) {
      const row: SavedRow = {
        ...Object.fromEntries(columns),
        id,
        language,
        published_at:
          publishedAt ?? there.find((one) => one.language === language)?.published_at ?? now,
        // The version of now is saved together with this.
        changed_at: before.length ? now : null,
        more,
        seo,
        languages: JSON.stringify([...own, ...others]),
      };
      const [shown] = yield* present(collection, [row], { withPrivate: true, whole: true });
      const first = !before.some((one) => one.language === language);
      const payload = { collection: ownName, entry: shown ?? {}, language, first };
      return yield* events.save("content.published", payload, extension);
    }),
  );
  return statements.flat();
});

const parseMore = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject));
