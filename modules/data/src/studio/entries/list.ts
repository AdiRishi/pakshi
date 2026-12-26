import type { Fields } from "@repo/definition";
import { decode, filesIn, findFiles } from "@repo/fields";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import type { StaffInput } from "../../contract/staff.ts";
import { isAsked } from "../../publishing/review.ts";
import { stateColumns, stateIn } from "../../publishing/state.ts";
import { draftsOf, isOffline, isOnline } from "../../publishing/summary.ts";
import { checkLimit, readPage } from "../../reading/page.ts";
import { parseMore } from "../../reading/rows.ts";
import { chooseLanguage } from "../../reading/scope.ts";
import { Collections } from "../../schema/collections.ts";
import { literal } from "../../schema/text.ts";
import { referencesIn } from "../../titles/references.ts";
import { readersClock, titleColumn, titleReader, titlesOf } from "../../titles/title.ts";
import { columnsFor } from "../columns.ts";
import { findForContent } from "../find.ts";
import { narrow } from "../search.ts";

/** `pakshi_entries` has an index for each, so that a list doesn't read the whole collection. */
const scopes = {
  all: "1",
  draft: isOffline,
  published: isOnline,
  changed: "e.changed <> '[]'",
  scheduled: "e.publish_at IS NOT NULL",
  review: `e.${isAsked}`,
};

const scopeOf = Effect.fnUntraced(function* (show: StaffInput<"content.list">["show"]) {
  if (Predicate.isString(show)) return scopes[show];
  const language = yield* chooseLanguage(show.missingIn);
  return `${isOnline} AND e.live -> ${literal(`$."${language}"`)} IS NULL`;
});

export const listEntries = Effect.fn("content.list")(function* (input: StaffInput<"content.list">) {
  const { seen: collection } = yield* findForContent(input.collection);
  const language = yield* chooseLanguage(input.language);
  const collections = yield* (yield* Collections).forStaff;
  const readTitle = titleReader(collections, collection, yield* readersClock);
  const drafts = draftsOf(collection, language);
  const { rows, nextCursor } = yield* readPage({
    withPrivate: true,
    collection: drafts,
    columns: `e.id, e.more, ${stateColumns(collection, "e")}, ${titleColumn(collections, drafts, "e", language)} AS title`,
    wanted: yield* narrow(drafts, language, yield* scopeOf(input.show), input),
    orderBy: input.orderBy,
    newest: "updatedAt",
    limit: yield* checkLimit(input.limit),
    cursor: input.cursor,
    list: [input.show, language],
  });

  const fields: Fields = Object.fromEntries(
    columnsFor(collections, collection).flatMap((name) => {
      const field = collection.fields.get(name)?.field;
      return field ? [[name, field] as const] : [];
    }),
  );
  const summaries = rows.map((row) => parseMore(row.more ?? "{}"));
  const fileOf = yield* findFiles(summaries.flatMap((stored) => filesIn(fields, stored)));
  const items = yield* Effect.forEach(rows, (row, index) =>
    Effect.map(stateIn(collection, row), (state) => ({
      id: String(row.id),
      title: readTitle(row.title),
      values: decode(fields, summaries[index] ?? {}, { withPrivate: true, whole: false, fileOf }),
      ...state,
    })),
  );
  const references = summaries.flatMap((stored) => referencesIn(fields, stored));
  const titles = yield* titlesOf(collections, references, language);
  return { items, nextCursor, titles };
});
