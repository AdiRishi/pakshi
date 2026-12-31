import { permissionOn } from "@repo/definition";
import { checkLimit } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { StaffInput } from "../../contract/staff.ts";
import { draftsOf } from "../../publishing/summary.ts";
import { readPageOf, rowsOf } from "../../reading/page.ts";
import { chooseLanguage } from "../../reading/scope.ts";
import { Collections } from "../../schema/collections.ts";
import { readersClock, titleColumn, titleReader } from "../../titles/title.ts";
import { findForContent } from "../find.ts";

type Asked = StaffInput<"content.list_deleted">;

const findDeleted = Effect.fnUntraced(function* ({ collection: name, language: asked }: Asked) {
  const { seen } = yield* findForContent(name);
  const language = yield* chooseLanguage(asked);
  const collection = draftsOf(seen, language, "deleted");
  return {
    seen,
    language,
    asked: {
      withPrivate: true,
      collection,
      wanted: { text: "1", values: [] },
      orderBy: [],
      newest: "deletedAt",
      list: ["deleted"],
    },
  };
});

/** All that the list has, for whoever chooses many of them. */
export const chooseDeleted = Effect.fnUntraced(function* (input: Asked) {
  const { seen, asked } = yield* findDeleted(input);
  return {
    ...(yield* rowsOf(asked)),
    id: "e.id",
    addedAt: "e.deleted_at",
    names: [permissionOn(seen.name, "read")],
  };
});

export const listDeleted = Effect.fn("content.list_deleted")(function* (input: Asked) {
  const { seen: collection, language, asked } = yield* findDeleted(input);
  const collections = yield* Collections.forStaff;
  const column = yield* titleColumn(collections, asked.collection, "e", language);
  const { rows, nextCursor, total, seen } = yield* readPageOf({
    ...asked,
    columns: { text: `e.id, e.deleted_at, ${column.text} AS title`, values: column.values },
    limit: yield* checkLimit(input.limit),
    cursor: input.cursor,
    total: input.total,
  });
  const readTitle = titleReader(collections, collection, yield* readersClock);
  const items = rows.map(({ id, deleted_at, title }) => ({
    id: String(id),
    title: readTitle(title),
    deletedAt: Number(deleted_at),
  }));
  return { items, nextCursor, total, seen };
});
