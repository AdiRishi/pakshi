import type { InputOf } from "@repo/module/contract";
import { Call, Database, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { DraftSummary, type email, SavedDraft } from "../contract/index.ts";
import { fitsEmail, subjectOf } from "../sending/check.ts";
import { forStaff } from "../texts/staff/index.ts";

const readSummaries = rowsOf(DraftSummary);
const readDrafts = rowsOf(
  Schema.Struct({
    ...SavedDraft.fields,
    document: Schema.fromJsonString(SavedDraft.fields.document),
  }),
);

export const checkDraft = Effect.fnUntraced(function* (
  draft: InputOf<typeof email, "preview_draft">,
) {
  const { definition } = (yield* Call).release;
  if (!definition.languages.includes(draft.language))
    return yield* staffRefusal("invalid", forStaff.said("draft.language"), {
      fields: ["language"],
    });
  if (!fitsEmail(draft)) return yield* staffRefusal("invalid", forStaff.said("refused.tooLarge"));
});

export const drafts = Effect.fn("email.drafts")(function* ({
  before,
}: InputOf<typeof email, "drafts">) {
  const { sql } = yield* Database;
  const earlier = before
    ? sql`WHERE (updated_at, id) < (${before.updatedAt}, ${before.id})`
    : sql``;
  const rows = yield* readSummaries(sql`SELECT id, revision, created_by AS createdBy,
    updated_by AS updatedBy, updated_at AS updatedAt, json_extract(document, '$.language') AS language,
    json_extract(document, '$.subject') AS subject FROM email_drafts ${earlier}
    ORDER BY updated_at DESC, id DESC LIMIT 100`);
  return rows.map((row) => ({ ...row, subject: subjectOf(row.subject) }));
});

export const openDraft = Effect.fn("email.openDraft")(function* ({
  id,
}: InputOf<typeof email, "open_draft">) {
  const { sql } = yield* Database;
  const [draft] = yield* readDrafts(sql`SELECT id, revision, created_by AS createdBy,
    updated_by AS updatedBy, updated_at AS updatedAt, document FROM email_drafts WHERE id = ${id}`);
  if (!draft) return yield* staffRefusal("not_found", forStaff.said("draft.missing"));
  return draft;
});

const changed = () => staffRefusal("condition", forStaff.said("draft.changed"));

export const saveDraft = Effect.fn("email.saveDraft")(function* ({
  expected,
  document,
}: InputOf<typeof email, "save_draft">) {
  const { staff } = yield* Call;
  if (!staff) return yield* staffRefusal("invalid", forStaff.said("change.nobody"));
  yield* checkDraft(document);
  const { sql } = yield* Database;
  const revision = crypto.randomUUID();
  const row = {
    revision,
    document: JSON.stringify(document),
    updated_by: staff.id,
    updated_at: yield* Clock.currentTimeMillis,
  };
  if (expected === null) {
    const id = crypto.randomUUID();
    yield* sql`INSERT INTO email_drafts ${sql.insert({ id, created_by: staff.id, ...row })}`;
    return { id, revision };
  }
  const [saved] = yield* sql`UPDATE email_drafts SET ${sql.update(row)}
    WHERE id = ${expected.id} AND revision = ${expected.revision} RETURNING id`;
  if (!saved) return yield* changed();
  return { id: expected.id, revision };
});

export const discardDraft = Effect.fn("email.discardDraft")(function* ({
  id,
  revision,
}: InputOf<typeof email, "discard_draft">) {
  const { sql } = yield* Database;
  const [removed] =
    yield* sql`DELETE FROM email_drafts WHERE id = ${id} AND revision = ${revision} RETURNING id`;
  if (!removed) return yield* changed();
});
