import { isGallery, type FieldDefinition } from "@repo/definition";
import { foldedValues, isMoney, itemsIn, keyOf, type StoredValue } from "@repo/fields";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { columnTypeOf, type Collection } from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";
import { type Draft } from "./draft.ts";
import { valuesIn } from "./values-in.ts";

/** Staff play these from the list. Any other file only has a name to show. */
export const isForRecordings = (field: FieldDefinition) =>
  field.kind === "file" && field.types?.some((type) => /^(?:audio|video)\//u.test(type)) === true;

/** What a list can show. Longer texts and lists stay in the draft, which can be large. */
export const fitsInList = (field: FieldDefinition) =>
  field.kind === "image" ||
  isGallery(field) ||
  isForRecordings(field) ||
  isMoney(field) ||
  (columnTypeOf(field) !== null &&
    field.kind !== "privateLink" &&
    !(field.kind === "text" && field.multiline));

/** What a list shows of a field, or what its search looks through in a group or an address. */
function shortOf(field: FieldDefinition, value: StoredValue): StoredValue {
  if (fitsInList(field) || field.kind === "address") return value;
  if (field.kind !== "group") return null;
  return itemsIn(field, value).map(({ fields, values }) =>
    Object.fromEntries(
      Object.entries(fields).flatMap(([name, inside]) => {
        const key = keyOf(name, inside);
        const isPrivate = "private" in inside && inside.private === true;
        const short = isPrivate ? null : shortOf(inside, values[key] ?? null);
        return short === null ? [] : [[key, short]];
      }),
    ),
  );
}

/** The short values of a draft in each language, so that a list never has to read whole drafts. */
export const summaryOf = Effect.fnUntraced(function* (collection: Collection, draft: Draft) {
  const { languages } = (yield* Call).release.definition;
  const fields = [...collection.fields.values()];
  const summary = languages.map((language) => {
    const values = valuesIn(collection, draft, language, languages);
    const own = fields.flatMap(({ key, field }): [string, StoredValue][] => {
      const value = shortOf(field, values[key] ?? null);
      return value === null ? [] : [[key, value]];
    });
    return [language, Object.fromEntries(own)] as const;
  });
  return {
    summary: JSON.stringify(Object.fromEntries(summary)),
    folded: JSON.stringify(
      Object.fromEntries(
        summary.map(([language, values]) => [language, foldedValues(values, fields)]),
      ),
    ),
  };
});

/** Whether visitors see a row `e` of `draftsOf` in some language. An index has the same words. */
export const isOnline = "(e.live = '{}') = 0";
export const isOffline = "(e.live = '{}') = 1";

const system = {
  id: "id",
  updatedAt: "updated_at",
  deletedAt: "deleted_at",
  publishedAt: "published_at",
};

export type WhichDrafts = "there" | "deleted" | "all";
const whichRows = {
  there: "n.deleted_at IS NULL",
  deleted: "n.deleted_at IS NOT NULL",
  all: "1",
} satisfies Record<WhichDrafts, string>;

/**
 * The drafts of a collection in one language, to read them like what is published. `anywhere` has the
 * values in every language, for an entry that nobody has translated yet.
 */
export function draftsOf<One extends Collection>(
  collection: One,
  language: string,
  which: WhichDrafts = "there",
): One {
  const { name, table, fields } = collection;
  const from = (
    index: string,
  ) => `(SELECT n.rowid AS row, n.id, ${literal(language)} AS language, n.revision, n.changed, n.rewritten, n.lacking, n.publish_at, n.publish_languages,
        n.publish_problem, n.planned_by, n.plan_is_old, n.offline_at, n.offline_by, n.last_step, n.review, n.live, n.created_at, n.updated_at, n.updated_by, n.deleted_at,
        (SELECT min(l.published_at) FROM ${identifier(table)} l WHERE l.id = n.id) AS published_at,
        coalesce(n.summary -> ${literal(`$."${language}"`)}, '{}') AS more, n.summary AS anywhere,
        n.folded -> ${literal(`$."${language}"`)} AS folded, n.folded AS folded_anywhere
      FROM pakshi_entries n${index} WHERE n.collection = ${literal(name)}
        AND ${whichRows[which]})`;
  return {
    ...collection,
    source: from(""),
    byRow: from(" NOT INDEXED"),
    fields: new Map([...fields].map(([field, stored]) => [field, { ...stored, place: "more" }])),
    system: new Map(Object.entries(system)),
    isDrafts: true,
  };
}
