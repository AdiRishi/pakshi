import { Database, Refusal, rowsOf, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../../contract/staff.ts";
import { noteFor } from "../../publishing/review.ts";
import { literal } from "../../schema/text.ts";
import { forStaff } from "../../texts/staff/index.ts";
import { approve, isModerated } from "../../writing/moderation.ts";
import { findForRecords } from "../find.ts";
import { recordAfter } from "./open.ts";
import { changedSince } from "./save.ts";

const readVersion = rowsOf(Schema.Struct({ version: Schema.NullOr(Schema.String) }));

const findModerated = Effect.fnUntraced(function* (name: string) {
  const { whole } = yield* findForRecords(name);
  if (isModerated(whole)) return whole;
  return yield* new Refusal({
    code: "invalid",
    message: `Nobody approves the records of ${name}.`,
    fix: `Add moderated: true to ${name}.`,
    collection: name,
  });
});

/** What waits in a record, or `null` if everybody reads it as it is. Refuses it if somebody has changed that since. */
const asSeen = Effect.fnUntraced(function* (
  { name, table }: { readonly name: string; readonly table: string },
  { id, version }: { readonly id: string; readonly version?: string },
) {
  const { sql } = yield* Database;
  const [found] = yield* readVersion(sql`SELECT m.version FROM ${sql(table)} e
    LEFT JOIN pakshi_moderated m ON m.collection = ${name} AND m.id = e.id
    WHERE e.id = ${id} AND e.deleted_at IS NULL AND e.held_until IS NULL`);
  if (!found) return yield* staffRefusal("not_found", forStaff.said("gone"), { collection: name });
  if (version !== undefined && found.version !== null && found.version !== version)
    return yield* changedSince(name);
  return found.version;
});

export const approveRecord = Effect.fn("records.approve")(function* (
  input: StaffInput<"records.approve">,
) {
  const { batch } = yield* Database;
  const collection = yield* findModerated(input.collection);
  yield* transaction(
    Effect.gen(function* () {
      // A colleague was faster, or its owner went back to the approved words.
      if ((yield* asSeen(collection, input)) === null) return;
      yield* Effect.orDie(
        batch(yield* approve(collection, { text: "m.id = ?", values: [input.id] })),
      );
    }),
  );
  return yield* recordAfter(input);
});

/**
 * What everybody reads stays as it is, and the owner reads why. It gets a new version, so a colleague
 * who has it open sees this before they can approve it.
 */
export const sendRecordBack = Effect.fn("records.send_back")(function* (
  input: StaffInput<"records.send_back">,
) {
  const { sql } = yield* Database;
  const collection = yield* findModerated(input.collection);
  const { name } = collection;
  const note = yield* noteFor(input);
  const now = yield* Clock.currentTimeMillis;
  yield* transaction(
    Effect.gen(function* () {
      if ((yield* asSeen(collection, input)) === null)
        return yield* staffRefusal("condition", forStaff.said("review.approved"), {
          collection: name,
        });
      yield* sql`UPDATE pakshi_moderated SET state = 'sent_back', note = ${note},
        version = ${crypto.randomUUID()}, changed_at = ${now}
        WHERE collection = ${name} AND id = ${input.id}`;
    }),
  );
  return yield* recordAfter(input);
});

const ofMark = (name: string, column: string) =>
  `(SELECT ${column} FROM pakshi_moderated w WHERE w.collection = ${literal(name)} AND w.id = e.id)`;
/** For whoever chooses many: the version of what waits, and when somebody wrote it. */
export const wordsRead = (name: string) => ({
  version: `coalesce(${ofMark(name, "version")}, '')`,
  changedAt: `coalesce(${ofMark(name, "changed_at")}, 0)`,
});

/** Which rows `e` wait until somebody who may approve them has read them. */
export const isForReview = (name: string) =>
  `e.id IN (SELECT id FROM pakshi_moderated
    WHERE collection = ${literal(name)} AND state = 'waiting')`;
