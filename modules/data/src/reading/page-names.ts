import { labelOf } from "@repo/definition";
import { isOptional } from "@repo/fields";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { valueOf } from "../conditions/sql.ts";
import type { EntryName } from "../publishing/draft.ts";
import { Collections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import type { PublishedIn } from "./pages.ts";
import { addressesOf, parseAddresses } from "./rows.ts";

const parseTitles = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.NullOr(Schema.String))),
);

const readRows = rowsOf(
  Schema.Struct({ id: Schema.String, addresses: Schema.String, titles: Schema.String }),
);

/** A page as visitors know it now. */
interface PageName {
  /** Its addresses, one for each language in which it is online. */
  readonly published: readonly PublishedIn[];
  /** Its title in each of them, if it has one there. */
  readonly titles: { readonly [language: string]: string };
  /** What to call it otherwise, which is the same in every language. */
  readonly label: string;
}
const nowhere: PageName = { published: [], titles: {}, label: "" };

/**
 * The short text that names an entry for visitors, so never a private one. The first text of a page
 * that there is only one of is often a headline, so only a field called `title` names it.
 */
function titleField({ definition, fields }: Collection) {
  const texts = [...fields.values()].filter(
    ({ field }) => field.kind === "text" && !field.multiline && !field.format && !field.private,
  );
  if (definition.made === "single") return texts.find(({ name }) => name === "title")?.name;
  return (texts.find(({ field }) => !isOptional(field)) ?? texts[0])?.name;
}

/** The pages of some entries, in every language in which they are online. */
export const readPages = Effect.fnUntraced(function* (entries: readonly EntryName[]) {
  const { sql } = yield* Database;
  const collections = yield* (yield* Collections).all;
  const known = new Map<string, PageName>();
  for (const [name, all] of Map.groupBy(entries, ({ collection }) => collection)) {
    const collection = collections.get(name);
    if (collection?.definition.path === undefined) continue;
    const title = titleField(collection);
    const rows = yield* readRows(
      sql.unsafe(
        `SELECT e.id, ${addressesOf(collection, "e")} AS addresses,
            (SELECT json_group_object(l.language, ${title === undefined ? "NULL" : valueOf(collection, title, "l")})
              FROM ${collection.source} l WHERE l.id = e.id) AS titles
          FROM (SELECT value AS id FROM json_each(?)) e`,
        [JSON.stringify([...new Set(all.map(({ id }) => id))])],
      ),
    );
    for (const { id, addresses, titles } of rows)
      known.set(JSON.stringify([name, id]), {
        published: parseAddresses(addresses),
        titles: Object.fromEntries(
          Object.entries(parseTitles(titles)).flatMap(([language, one]) =>
            one ? [[language, one]] : [],
          ),
        ),
        label: labelOf(name, collection.definition),
      });
  }
  return ({ collection, id }: EntryName) => known.get(JSON.stringify([collection, id])) ?? nowhere;
});
