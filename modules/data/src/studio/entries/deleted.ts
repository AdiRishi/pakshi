import * as Effect from "effect/Effect";

import type { StaffInput } from "../../contract/staff.ts";
import { draftsOf } from "../../publishing/summary.ts";
import { readPageOf } from "../../reading/page.ts";
import { chooseLanguage } from "../../reading/scope.ts";
import { Collections } from "../../schema/collections.ts";
import { readersClock, titleColumn, titleReader } from "../../titles/title.ts";
import { findForContent } from "../find.ts";

export const listDeleted = Effect.fn("content.list_deleted")(function* ({
  collection: name,
  language: asked,
  cursor,
}: StaffInput<"content.list_deleted">) {
  const { seen: collection } = yield* findForContent(name);
  const collections = yield* (yield* Collections).forStaff;
  const language = yield* chooseLanguage(asked);
  const drafts = draftsOf(collection, language, "deleted");
  const { rows, nextCursor, total } = yield* readPageOf({
    withPrivate: true,
    collection: drafts,
    columns: `e.id, e.deleted_at, ${titleColumn(collections, drafts, "e", language)} AS title`,
    wanted: { text: "1", values: [] },
    orderBy: [],
    newest: "deletedAt",
    limit: 50,
    cursor,
    list: ["deleted"],
  });
  const readTitle = titleReader(collections, collection, yield* readersClock);
  const items = rows.map(({ id, deleted_at, title }) => ({
    id: String(id),
    title: readTitle(title),
    deletedAt: Number(deleted_at),
  }));
  return { items, nextCursor, total };
});
