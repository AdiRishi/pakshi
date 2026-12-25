import { Call, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { StaffInput } from "../../contract/staff.ts";
import { checkLimit, readPage } from "../../reading/page.ts";
import type { Collection } from "../../schema/layout.ts";
import { findForRecords } from "../find.ts";
import { narrow } from "../search.ts";
import { recordColumns, showRecords } from "./show.ts";

type Listed = Pick<
  StaffInput<"records.list">,
  "show" | "search" | "where" | "orderBy" | "limit" | "cursor"
>;

/** One that somebody still pays for isn't a record yet, and one that they didn't pay for never was. */
const scopes = {
  all: "e.deleted_at IS NULL AND e.held_until IS NULL",
  new: "e.deleted_at IS NULL AND e.held_until IS NULL AND e.handled_at IS NULL",
  handled: "e.deleted_at IS NULL AND e.held_until IS NULL AND e.handled_at IS NOT NULL",
  deleted: "e.deleted_at IS NOT NULL AND e.held_until IS NULL",
};

export const readRecords = Effect.fnUntraced(function* (collection: Collection, input: Listed) {
  const { show, orderBy, limit, cursor } = input;
  if (collection.definition.made !== "form" && (show === "new" || show === "handled"))
    return yield* new Refusal({
      code: "invalid",
      message: "Only what visitors sent with a form can be new or handled.",
      collection: collection.name,
    });
  const listed: Collection = {
    ...collection,
    system: new Map([...collection.system, ["deletedAt", "deleted_at"]]),
  };
  const { languages } = (yield* Call).release.definition;
  return yield* readPage({
    withPrivate: true,
    collection: listed,
    columns: yield* recordColumns(collection, false),
    wanted: yield* narrow(listed, languages[0], scopes[show], input),
    orderBy,
    newest: show === "deleted" ? "deletedAt" : "createdAt",
    limit,
    cursor,
    list: [show],
  });
});

export const listRecords = Effect.fn("records.list")(function* (input: StaffInput<"records.list">) {
  const collection = yield* findForRecords(input.collection);
  const limit = yield* checkLimit(input.limit);
  const { rows, nextCursor } = yield* readRecords(collection, { ...input, limit });
  const { records, titles } = yield* showRecords(collection, rows, false);
  return { items: records, nextCursor, titles };
});
