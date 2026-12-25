import type { Fields } from "@repo/definition";
import { Call } from "@repo/runtime";
import * as Effect from "effect/Effect";

import type { StaffInput } from "../../contract/staff.ts";
import { stateColumns, stateIn } from "../../publishing/state.ts";
import { draftsOf } from "../../publishing/summary.ts";
import { checkLimit, readPage } from "../../reading/page.ts";
import { findFiles } from "../../reading/present.ts";
import { parseMore } from "../../reading/rows.ts";
import { chooseLanguage } from "../../reading/scope.ts";
import { Collections } from "../../schema/collections.ts";
import { identifier } from "../../schema/text.ts";
import { referencesIn } from "../../titles/references.ts";
import { titleColumn, titleFrom, titlesOf } from "../../titles/title.ts";
import { decode, filesIn } from "../../values/decode.ts";
import { columnsFor } from "../columns.ts";
import { findForContent } from "../find.ts";
import { narrow } from "../search.ts";

export const listEntries = Effect.fn("content.list")(function* (input: StaffInput<"content.list">) {
  const collection = yield* findForContent(input.collection);
  const language = yield* chooseLanguage(input.language);
  const { timeZone } = (yield* Call).release.definition;
  const drafts = draftsOf(collection, language);
  const live = `SELECT 1 FROM ${identifier(collection.table)} l WHERE l.id = e.id`;
  const scopes = {
    all: "1",
    draft: `NOT EXISTS (${live})`,
    published: `EXISTS (${live})`,
    changed: `EXISTS (${live} AND l.language IN (SELECT value FROM json_each(e.changed)))`,
    scheduled: "e.publish_at IS NOT NULL",
  };
  const { rows, nextCursor } = yield* readPage({
    collection: drafts,
    columns: `e.id, e.more, ${stateColumns(collection, "e")}, ${titleColumn(drafts, "e")} AS title`,
    wanted: yield* narrow(drafts, scopes[input.show], input),
    orderBy: input.orderBy,
    newest: "updatedAt",
    limit: yield* checkLimit(input.limit),
    cursor: input.cursor,
    list: [input.show, language],
  });

  const fields: Fields = Object.fromEntries(
    columnsFor(collection).flatMap((name) => {
      const field = collection.fields.get(name)?.field;
      return field ? [[name, field] as const] : [];
    }),
  );
  const summaries = rows.map((row) => parseMore(row.more ?? "{}"));
  const fileOf = yield* findFiles(summaries.flatMap((stored) => filesIn(fields, stored)));
  const items = yield* Effect.forEach(rows, (row, index) =>
    Effect.map(stateIn(collection, row), (state) => ({
      id: String(row.id),
      title: titleFrom(collection, row.title ?? null, timeZone),
      values: decode(fields, summaries[index] ?? {}, { withPrivate: true, whole: false, fileOf }),
      ...state,
    })),
  );
  const references = summaries.flatMap((stored) => referencesIn(fields, stored));
  const titles = yield* titlesOf(yield* (yield* Collections).all, references, language);
  return { items, nextCursor, titles };
});
