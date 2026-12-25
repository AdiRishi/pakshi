import { Call, Database, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { actionsOn } from "../actions/actions.ts";
import type { StaffInput } from "../contract/staff.ts";
import { chooseLanguage } from "../reading/scope.ts";
import { Collections } from "../schema/collections.ts";
import { fieldsOf, isContent, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { pointsInto } from "../titles/references.ts";
import { titleColumn, titleFrom, titleSource } from "../titles/title.ts";
import { findForContent, findForRecords } from "./find.ts";
import { searchFor } from "./search.ts";

type Asked = StaffInput<"content.choices">;

interface Choosing {
  readonly language: string;
  readonly search: string | null;
  /** Something that isn't published yet can be chosen too. */
  readonly isDraftFine: boolean;
}

/** The entries of a collection that somebody can choose, the newest first. */
export const chooseFrom = Effect.fnUntraced(function* (
  target: Collection,
  { language, search, isDraftFine }: Choosing,
) {
  const { sql } = yield* Database;
  const { timeZone } = (yield* Call).release.definition;
  const source = titleSource(target, yield* chooseLanguage(language));
  const isPublished = `EXISTS (SELECT 1 FROM ${identifier(target.table)} l WHERE l.id = e.id)`;
  const there = isContent(target.definition)
    ? isDraftFine
      ? "1"
      : isPublished
    : "e.deleted_at IS NULL AND e.held_until IS NULL";
  const found = searchFor(source, search);
  const newest = isContent(target.definition) ? "updated_at" : "created_at";
  const rows = yield* sql.unsafe<{ id: string; title: string | number | null }>(
    `SELECT e.id, ${titleColumn(source, "e")} AS title FROM ${source.source} e
      WHERE ${there} AND ${found.text} ORDER BY e.${newest} DESC LIMIT 50`,
    found.values,
  );
  return rows.map(({ id, title }) => ({ id, title: titleFrom(target, title, timeZone) }));
});

/** What a reference of this collection can point at, also when staff don't see it otherwise. */
const choicesFor = Effect.fnUntraced(function* (from: Collection, { to, language, search }: Asked) {
  const { handlers } = (yield* Call).release.definition;
  const target = (yield* (yield* Collections).all).get(to);
  const inputs = actionsOn(from, handlers).map(({ input }) => input);
  if (!target || ![fieldsOf(from.definition), ...inputs].some((fields) => pointsInto(fields, to)))
    return yield* new Refusal({
      code: "invalid",
      message: "Nothing here can point there.",
      collection: from.name,
    });
  // Visitors read what a record points at, so it has to be published. Two drafts can wait together.
  const isDraftFine = isContent(from.definition);
  return yield* chooseFrom(target, { language, search, isDraftFine });
});

export const choicesForContent = (input: Asked) =>
  Effect.flatMap(findForContent(input.collection), (from) => choicesFor(from, input));
export const choicesForRecords = (input: Asked) =>
  Effect.flatMap(findForRecords(input.collection), (from) => choicesFor(from, input));
