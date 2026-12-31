import { isTableField, tableColumns, type Fields } from "@repo/definition";
import { decode, filesIn, findFiles } from "@repo/fields";
import { checkLimit } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import type { StaffInput } from "../../contract/staff.ts";
import { isAsked } from "../../publishing/review.ts";
import { stateColumns, stateIn } from "../../publishing/state.ts";
import { draftsOf, isOffline, isOnline } from "../../publishing/summary.ts";
import { readPageOf, rowsOf } from "../../reading/page.ts";
import { visibleLinks } from "../../reading/references.ts";
import { parseMore } from "../../reading/rows.ts";
import { chooseLanguage } from "../../reading/scope.ts";
import { Collections } from "../../schema/collections.ts";
import type { ShownCollection } from "../../schema/layout.ts";
import { literal } from "../../schema/text.ts";
import { namedBy } from "../../titles/references.ts";
import { readersClock, titleColumn, titleReader, titlesAndNames } from "../../titles/title.ts";
import { columnsFor } from "../columns.ts";
import { findForContent } from "../find.ts";
import { namedIn } from "../named.ts";
import { inPieces, narrow } from "../search.ts";

/** `pakshi_entries` has an index for each, so that a list doesn't read the whole collection. */
const scopes = {
  all: "1",
  draft: isOffline,
  published: isOnline,
  changed: "e.changed <> '[]'",
  scheduled: "e.plan IS NOT NULL",
  review: `e.${isAsked}`,
};

const scopeOf = Effect.fnUntraced(function* (show: StaffInput<"content.list">["show"]) {
  if (Predicate.isString(show)) return scopes[show];
  if ("changedIn" in show) {
    const language = yield* chooseLanguage(show.changedIn);
    return `${scopes.changed}
      AND EXISTS (SELECT 1 FROM json_each(e.rewritten) WHERE value = ${literal(language)})`;
  }
  const language = yield* chooseLanguage(show.missingIn);
  const isLacking = `EXISTS (SELECT 1 FROM json_each(e.lacking) WHERE value = ${literal(language)})`;
  return `${isOnline} AND (e.live -> ${literal(`$."${language}"`)} IS NULL OR ${isLacking})`;
});

const findDrafts = Effect.fnUntraced(function* (
  drafts: ShownCollection,
  language: string,
  { show, search, where, orderBy }: StaffInput<"content.list">,
) {
  return {
    withPrivate: true,
    collection: drafts,
    wanted: yield* narrow(drafts, language, yield* scopeOf(show), { search, where, orderBy }),
    orderBy,
    newest: "updatedAt",
    list: [show, language, search, where],
  };
});

/** All that the list has, for whoever chooses many of them. */
export const chooseEntries = Effect.fnUntraced(function* (input: StaffInput<"content.list">) {
  const { seen: collection } = yield* findForContent(input.collection);
  const language = yield* chooseLanguage(input.language);
  return {
    ...(yield* rowsOf(yield* findDrafts(draftsOf(collection, language), language, input))),
    id: "e.id",
    version: "e.revision",
    addedAt: "e.created_at",
    changedAt: "e.updated_at",
    names: yield* namedIn(collection, input),
  };
});

export const listEntries = Effect.fn("content.list")(function* (input: StaffInput<"content.list">) {
  const { seen: collection } = yield* findForContent(input.collection);
  const language = yield* chooseLanguage(input.language);
  const collections = yield* Collections.forStaff;
  const readTitle = titleReader(collections, collection, yield* readersClock);
  const drafts = draftsOf(collection, language);
  const column = yield* titleColumn(collections, drafts, "e", language);
  const { rows, nextCursor, total, seen } = yield* readPageOf({
    ...(yield* inPieces(yield* findDrafts(drafts, language, input))),
    columns: {
      text: `e.id, e.more, ${stateColumns(collection, "e")}, ${column.text} AS title`,
      values: column.values,
    },
    limit: yield* checkLimit(input.limit),
    cursor: input.cursor,
    total: input.total,
  });

  const columns = new Set(columnsFor(collections, collection));
  const configured = tableColumns(collection.definition.views ?? []);
  for (const name of [...(configured ?? []), ...(input.columns ?? [])]) {
    const field = collection.fields.get(name)?.field;
    if (field && isTableField("content", field)) columns.add(name);
  }
  const fields: Fields = Object.fromEntries(
    [...columns].flatMap((name) => {
      const field = collection.fields.get(name)?.field;
      return field ? [[name, field] as const] : [];
    }),
  );
  const summaries = rows.map((row) => parseMore(row.more ?? "{}"));
  const fileOf = yield* findFiles(summaries.flatMap((stored) => filesIn(fields, stored)));
  const references = summaries.flatMap((stored) => namedBy(fields, stored));
  const titles = yield* titlesAndNames(collections, references, language);
  const canReference = visibleLinks(collections, titles);
  const items = yield* Effect.forEach(rows, (row, index) =>
    Effect.map(stateIn(collection, row), (state) => ({
      id: String(row.id),
      title: readTitle(row.title),
      values: decode(fields, summaries[index] ?? {}, {
        withPrivate: true,
        whole: false,
        fileOf,
        canReference,
      }),
      ...state,
    })),
  );
  return { items, nextCursor, total, seen, titles };
});
