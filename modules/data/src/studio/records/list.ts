import { Call, checkLimit } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import { actionAccess, actionsOn } from "../../actions/actions.ts";
import { conditionOf } from "../../conditions/sql.ts";
import type { StaffInput } from "../../contract/staff.ts";
import { readPageOf, rowsOf } from "../../reading/page.ts";
import { type Condition, staffSelection } from "../../reading/scope.ts";
import type { ShownCollection } from "../../schema/layout.ts";
import { findForRecords } from "../find.ts";
import { namedIn } from "../named.ts";
import { inPieces, narrow } from "../search.ts";
import { isForReview, wordsRead } from "./moderate.ts";
import { recordColumns, showRecords } from "./show.ts";

type Asked = Pick<StaffInput<"records.list">, "show" | "search" | "where" | "orderBy">;
type Listed = Asked &
  Pick<StaffInput<"records.list">, "cursor" | "total"> & { readonly limit: number };

/** One that somebody still pays for isn't a record yet, and one that they didn't pay for never was. */
const scopeOf = ({ name }: ShownCollection, show: Asked["show"]) =>
  ({
    all: "e.deleted_at IS NULL AND e.held_until IS NULL",
    for_review: `e.deleted_at IS NULL AND e.held_until IS NULL AND ${isForReview(name)}`,
    deleted: "e.deleted_at IS NOT NULL AND e.held_until IS NULL",
  })[show];

const findRecords = Effect.fnUntraced(function* (collection: ShownCollection, input: Asked) {
  const { show, search, where, orderBy } = input;
  const listed: ShownCollection = {
    ...collection,
    system: new Map([...collection.system, ["deletedAt", "deleted_at"]]),
  };
  const { languages } = (yield* Call).release.definition;
  return {
    withPrivate: true,
    collection: listed,
    wanted: yield* narrow(listed, languages[0], scopeOf(collection, show), input),
    orderBy,
    newest: show === "deleted" ? "deletedAt" : "createdAt",
    list: [show, search, where],
  };
});

export const readRecords = Effect.fnUntraced(function* (
  collection: ShownCollection,
  input: Listed,
) {
  const { limit, cursor, total } = input;
  return yield* readPageOf({
    ...(yield* inPieces(yield* findRecords(collection, input))),
    columns: yield* recordColumns(collection, false),
    limit,
    cursor,
    total,
  });
});

/** All that the list has, for whoever chooses many of them. */
export const chooseRecords = Effect.fnUntraced(function* (input: StaffInput<"records.list">) {
  const { seen: collection, whole } = yield* findForRecords(input.collection);
  const { staff, release } = yield* Call;
  const eligible = (operation: string, work: Schema.JsonObject): Condition => {
    if (operation !== "records.run_action") return staffSelection(collection, "e", staff, "edit");
    const action = actionsOn(whole, release.definition.handlers).find(
      (one) => one.name === work.action,
    );
    if (!action) return { text: "0", values: [] };
    const access = actionAccess(whole, action, staff);
    const fits = action.when ? conditionOf(whole, action.when, "e") : "1";
    return { text: `${access.text} AND (${fits})`, values: access.values };
  };
  return {
    ...(yield* rowsOf(yield* findRecords(collection, input))),
    id: "e.id",
    version: "e.version",
    ...(collection.staffScope && { eligible }),
    addedAt: input.show === "deleted" ? "e.deleted_at" : "e.created_at",
    changedAt: "e.updated_at",
    ...(collection.approved && { reads: wordsRead(collection.name) }),
    names: yield* namedIn(collection, input),
  };
});

export const listRecords = Effect.fn("records.list")(function* (input: StaffInput<"records.list">) {
  const { seen: collection } = yield* findForRecords(input.collection);
  const limit = yield* checkLimit(input.limit);
  const { rows, nextCursor, total, seen } = yield* readRecords(collection, { ...input, limit });
  const { records, titles } = yield* showRecords(collection, rows, false);
  return { items: records, nextCursor, total, seen, titles };
});
