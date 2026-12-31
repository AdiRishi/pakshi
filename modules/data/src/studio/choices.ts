import { Call, Database, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { actionsOn } from "../actions/actions.ts";
import type { StaffInput } from "../contract/staff.ts";
import { isOnline } from "../publishing/summary.ts";
import { chooseLanguage, sourceFor, staffSelection } from "../reading/scope.ts";
import { Collections } from "../schema/collections.ts";
import { fieldsOf, isContent, type Collection, type ShownCollection } from "../schema/layout.ts";
import { pointsInto } from "../titles/references.ts";
import {
  readersClock,
  readTitles,
  titleColumn,
  titleReader,
  titleSource,
} from "../titles/title.ts";
import { findForContent, findForRecords } from "./find.ts";
import { searchFor } from "./search.ts";

type Asked = StaffInput<"content.choices">;

interface Choosing {
  readonly directoryOf?: Collection | undefined;
  readonly language: string;
  readonly search: string | null;
  /** Something that isn't published yet can be chosen too. */
  readonly isDraftFine: boolean;
}

/** The entries of a collection that somebody can choose, the newest first. */
export const chooseFrom = Effect.fnUntraced(function* (
  target: ShownCollection,
  { language: asked, search, isDraftFine, directoryOf }: Choosing,
) {
  const { sql } = yield* Database;
  const clock = yield* readersClock;
  const collections = yield* Collections.forStaff;
  const language = yield* chooseLanguage(asked);
  const source = titleSource(target, language);
  const there = isContent(target.definition)
    ? isDraftFine
      ? "1"
      : isOnline
    : "e.deleted_at IS NULL AND e.held_until IS NULL";
  const { staff } = yield* Call;
  const access = directoryOf
    ? staffSelection(directoryOf, { directoryId: "e.id" }, staff)
    : staffSelection(target, "e", staff);
  const title = yield* titleColumn(collections, source, "e", language);
  const found = yield* searchFor(collections, source, language, search, !!directoryOf);
  const newest = isContent(target.definition) ? "updated_at" : "created_at";
  const rows = yield* readTitles(
    sql.unsafe(
      `SELECT e.id, ${title.text} AS title FROM ${sourceFor(source, found)} e
      WHERE ${there} AND ${access.text} AND ${found.text} ORDER BY e.${newest} DESC LIMIT 50`,
      [...title.values, ...access.values, ...found.values],
    ),
  );
  const read = titleReader(collections, target, clock);
  return rows.map(({ id, title }) => ({ id, title: read(title) }));
});

/** What a reference of this collection can point at, also when staff don't see it otherwise. */
const choicesFor = Effect.fnUntraced(function* (from: Collection, { to, language, search }: Asked) {
  const { handlers } = (yield* Call).release.definition;
  const target = (yield* Collections.forStaff).get(to);
  const inputs = actionsOn(from, handlers).map(({ input }) => input);
  if (!target || ![fieldsOf(from.definition), ...inputs].some((fields) => pointsInto(fields, to)))
    return yield* new Refusal({
      code: "invalid",
      message: "Nothing here can point there.",
      collection: from.name,
    });
  // Visitors read what a record points at, so it has to be published. Two drafts can wait together.
  const isDraftFine = isContent(from.definition);
  const directoryOf = from.staffScope?.directory === to ? from : undefined;
  return yield* chooseFrom(target, { language, search, isDraftFine, directoryOf });
});

export const choicesForContent = (input: Asked) =>
  Effect.flatMap(findForContent(input.collection), ({ seen }) => choicesFor(seen, input));
export const choicesForRecords = (input: Asked) =>
  Effect.flatMap(findForRecords(input.collection), ({ seen }) => choicesFor(seen, input));
