import { permissionOn } from "@repo/definition";
import { Call, Database, mayDo, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { checkContent } from "../checks/content.ts";
import { forStaff } from "../texts/staff/index.ts";
import { saveAll } from "../writing/parts.ts";
import { findContent, findRevision, languagesWith, unchanged, type SavedEntry } from "./draft.ts";
import { finished } from "./finished.ts";
import type { ToPublish } from "./publish.ts";

const Colleague = Schema.Struct({ id: Schema.String, name: Schema.String });

/** Somebody who may not publish asks for it, or got an answer. It ends once the entry goes online. */
export const Review = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("asked"),
    by: Colleague,
    revision: Schema.String,
    at: Schema.Int,
    languages: Schema.Array(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("sent_back"),
    by: Colleague,
    revision: Schema.String,
    at: Schema.Int,
    note: Schema.String,
    /** The ID of whoever asked. */
    to: Schema.String,
  }),
]);
const writeReview = Schema.encodeSync(Schema.fromJsonString(Review));

/** For a condition on a row of `pakshi_entries`. */
export const isAsked = "review ->> 'kind' = 'asked'";

const whoAsks = Effect.flatMap(Call, ({ staff }) =>
  staff
    ? Effect.succeed({ id: staff.id, name: staff.name })
    : Effect.die(new Error("Only staff can ask for a review.")),
);

/**
 * Asks somebody who may publish to do it. The draft has to be finished, so that nobody reviews
 * something that couldn't go online. It stays open for changes.
 */
export const askForReview = Effect.fn("data.askForReview")(function* (input: ToPublish) {
  const { sql } = yield* Database;
  const isUnchanged = yield* unchanged;
  const collection = yield* findContent(input.collection);
  const { draft, draft_revision } = yield* findRevision(input);
  const languages = yield* languagesWith(collection, input.languages);
  const { values, guards } = yield* finished(collection, draft, languages, input);
  yield* checkContent(collection, { id: input.id, out: draft, values });
  const { collection: name, id, revision } = input;
  const at = yield* Clock.currentTimeMillis;
  const review = writeReview({
    kind: "asked",
    by: yield* whoAsks,
    at,
    languages,
    revision: draft_revision,
  });
  yield* saveAll([
    isUnchanged({ collection: name, id }, revision),
    ...guards,
    sql`UPDATE pakshi_entries SET review = ${review}, revision = ${crypto.randomUUID()}
      WHERE collection = ${name} AND id = ${id}`,
  ]);
});

const reviewConflict = Effect.fnUntraced(function* (entry: SavedEntry) {
  yield* findRevision(entry);
  return yield* staffRefusal("condition", forStaff.said("review.over"), {
    collection: entry.collection,
  });
});

/** For whoever asked, and for those who could answer. */
export const withdrawReview = Effect.fn("data.withdrawReview")(function* (entry: SavedEntry) {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const isOpen = sql`collection = ${entry.collection} AND id = ${entry.id}
    AND revision = ${entry.revision} AND ${sql.literal(isAsked)}`;
  const mayAnswer = Number(mayDo(staff, permissionOn(entry.collection, "publish")));
  const [found] =
    yield* sql`UPDATE pakshi_entries SET review = NULL, revision = ${crypto.randomUUID()}
    WHERE ${isOpen} AND (${mayAnswer} OR review ->> '$.by.id' = ${staff?.id ?? null})
    RETURNING id`;
  if (found) return;
  const [others] = yield* sql`SELECT id FROM pakshi_entries WHERE ${isOpen}`;
  return yield* others
    ? staffRefusal("not_allowed", forStaff.said("review.others"), { collection: entry.collection })
    : reviewConflict(entry);
});

const longest = 1000;
/** What somebody writes who sends something back. */
export const noteFor = Effect.fnUntraced(function* ({
  collection,
  note: written,
}: {
  readonly collection: string;
  readonly note: string;
}) {
  const note = written.trim();
  if (note && note.length <= longest) return note;
  return yield* staffRefusal("invalid", forStaff.said("review.note", { most: longest }), {
    collection,
    fields: ["note"],
  });
});

/**
 * Leaves it a draft, and says why to whoever asked. It gets a new revision, so a colleague who has it
 * open sees this before they can publish it.
 */
export const sendBack = Effect.fn("data.sendBack")(function* ({
  note: written,
  ...entry
}: SavedEntry & { readonly note: string }) {
  const { sql } = yield* Database;
  const note = yield* noteFor({ ...entry, note: written });
  const by = yield* whoAsks;
  const at = yield* Clock.currentTimeMillis;
  const answer = writeReview({ kind: "sent_back", by, at, note, to: "", revision: "" });
  const [found] = yield* sql`UPDATE pakshi_entries
    SET review = json_set(${answer}, '$.to', review ->> '$.by.id', '$.revision', draft_revision),
      revision = ${crypto.randomUUID()}
    WHERE collection = ${entry.collection} AND id = ${entry.id} AND revision = ${entry.revision} AND ${sql.literal(isAsked)}
    RETURNING id`;
  if (!found) return yield* reviewConflict(entry);
});
