import { Call } from "@repo/runtime";
import * as Effect from "effect/Effect";

import type { StaffInput } from "../../contract/staff.ts";
import { draftsOf } from "../../publishing/summary.ts";
import { readPage } from "../../reading/page.ts";
import { chooseLanguage } from "../../reading/scope.ts";
import { titleColumn, titleFrom } from "../../titles/title.ts";
import { findForContent } from "../find.ts";

export const listDeleted = Effect.fn("content.list_deleted")(function* ({
  collection: name,
  language: asked,
  cursor,
}: StaffInput<"content.list_deleted">) {
  const collection = yield* findForContent(name);
  const { timeZone } = (yield* Call).release.definition;
  const drafts = draftsOf(collection, yield* chooseLanguage(asked), true);
  const { rows, nextCursor } = yield* readPage({
    withPrivate: true,
    collection: drafts,
    columns: `e.id, e.deleted_at, ${titleColumn(drafts, "e")} AS title`,
    wanted: { text: "1", values: [] },
    orderBy: [],
    newest: "deletedAt",
    limit: 50,
    cursor,
    list: ["deleted"],
  });
  const items = rows.map(({ id, deleted_at, title }) => ({
    id: String(id),
    title: titleFrom(collection, title ?? null, timeZone),
    deletedAt: Number(deleted_at),
  }));
  return { items, nextCursor };
});
