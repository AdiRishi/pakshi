import { permissionOn } from "@repo/definition";
import { Call, Database, mayWork, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { actionsOn } from "../actions/actions.ts";
import type { StaffInput } from "../contract/staff.ts";
import { isOnline } from "../publishing/summary.ts";
import { chooseLanguage, type Condition, sourceFor, staffSelection } from "../reading/scope.ts";
import { Collections, type ShownCollections } from "../schema/collections.ts";
import { fieldsOf, isContent, type Collection, type ShownCollection } from "../schema/layout.ts";
import { pointsInto } from "../titles/references.ts";
import {
  readersClock,
  readTitles,
  titleColumn,
  titleReader,
  titleSource,
} from "../titles/title.ts";
import { allowed, canSetScope, findForContent, findForRecords } from "./find.ts";
import { searchFor } from "./search.ts";

type Asked = StaffInput<"records.choices">;

interface Choosing {
  readonly directory?: { readonly from: Collection; readonly needs: "read" | "edit" };
  readonly language: string;
  readonly search: string | null;
  /** Something that isn't published yet can be chosen too. */
  readonly isDraftFine: boolean;
}

/** The entries of a collection that somebody can choose, the newest first. */
export const chooseFrom = Effect.fnUntraced(function* (
  target: ShownCollection,
  { language: asked, search, isDraftFine, directory }: Choosing,
) {
  const collections = yield* Collections.forStaff;
  const language = yield* chooseLanguage(asked);
  const source = titleSource(target, language);
  const there = isContent(target.definition)
    ? isDraftFine
      ? "1"
      : isOnline
    : "e.deleted_at IS NULL AND e.held_until IS NULL";
  const { staff } = yield* Call;
  const access = directory
    ? staffSelection(directory.from, { directoryId: "e.id", live: true }, staff, directory.needs)
    : staffSelection(target, "e", staff);
  const mayRead = mayWork(staff, permissionOn(target.name, "read"), target.staffScope?.directory);
  return yield* matchingTitles({
    collections,
    source,
    language,
    search,
    // A match in another field would tell what somebody can't read.
    titleOnly: !!directory || !mayRead,
    access: { text: `${there} AND ${access.text}`, values: access.values },
  });
});

export const matchingTitles = Effect.fnUntraced(function* ({
  collections,
  source,
  language,
  search,
  titleOnly,
  access,
}: {
  collections: ShownCollections;
  source: ShownCollection;
  language: string;
  search: string | null;
  titleOnly: boolean;
  access: Condition;
}) {
  const { sql } = yield* Database;
  const clock = yield* readersClock;
  const title = yield* titleColumn(collections, source, "e", language);
  const found = yield* searchFor(collections, source, language, search, titleOnly);
  const newest = source.isDrafts
    ? "updated_at"
    : isContent(source.definition)
      ? "published_at"
      : "created_at";
  const rows = yield* readTitles(
    sql.unsafe(
      `SELECT e.id, ${title.text} AS title FROM ${sourceFor(source, found)} e
      WHERE ${access.text} AND ${found.text} ORDER BY e.${newest} DESC LIMIT 50`,
      [...title.values, ...access.values, ...found.values],
    ),
  );
  const read = titleReader(collections, source, clock);
  return rows.map(({ id, title }) => ({ id, title: read(title) }));
});

/** What a reference of this collection can point at, also when staff don't see it otherwise. */
const choicesFor = Effect.fnUntraced(function* (
  from: Collection,
  { to, language, search, forCreate }: Asked,
) {
  const { release, staff } = yield* Call;
  const target = (yield* Collections.forStaff).get(to);
  const inputs = actionsOn(from, release.definition.handlers).map(({ input }) => input);
  if (!target || ![fieldsOf(from.definition), ...inputs].some((fields) => pointsInto(fields, to)))
    return yield* new Refusal({
      code: "invalid",
      message: "Nothing here can point there.",
      collection: from.name,
    });
  // Visitors read what a record points at, so it has to be published. Two drafts can wait together.
  const isDraftFine = isContent(from.definition);
  const directory = from.staffScope?.directory === to;
  if (forCreate && (!directory || !allowed(from).create || !canSetScope(from, staff))) return [];
  return yield* chooseFrom(target, {
    language,
    search,
    isDraftFine,
    ...(directory && { directory: { from, needs: forCreate ? "edit" : "read" } }),
  });
});

export const choicesForContent = (input: StaffInput<"content.choices">) =>
  Effect.flatMap(findForContent(input.collection), ({ seen }) => choicesFor(seen, input));
export const choicesForRecords = (input: Asked) =>
  Effect.flatMap(findForRecords(input.collection), ({ seen }) => choicesFor(seen, input));
