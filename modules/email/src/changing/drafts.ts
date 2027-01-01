import { Files } from "@repo/files";
import type { InputOf } from "@repo/module/contract";
import { Call, Database, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { DraftSummary, type email, SavedDraft } from "../contract/index.ts";
import { fitsEmail, subjectOf } from "../sending/check.ts";
import { forStaff } from "../texts/staff/index.ts";
import { draftPictures, type ReadMedia, unavailable } from "./pictures.ts";

const collection = "pakshi/email-draft";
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

const readDraft = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const [draft] = yield* readDrafts(sql`SELECT id, revision, created_by AS createdBy,
    updated_by AS updatedBy, updated_at AS updatedAt, document FROM email_drafts WHERE id = ${id}`);
  return draft;
});

export const openDraft = <Services>(readMedia: ReadMedia<Services>) =>
  Effect.fn("email.openDraft")(function* ({ id }: InputOf<typeof email, "open_draft">) {
    const draft = yield* readDraft(id);
    if (!draft) return yield* staffRefusal("not_found", forStaff.said("draft.missing"));
    const { available } = yield* draftPictures(readMedia, draft.document);
    const parts = draft.document.parts.map((part) => (available(part) ? part : { picture: null }));
    return { ...draft, document: { ...draft.document, parts } };
  });

const changed = () => staffRefusal("condition", forStaff.said("draft.changed"));

export const savedDocument = Effect.fnUntraced(function* ({
  id,
  revision,
}: InputOf<typeof email, "test_draft">) {
  const draft = yield* readDraft(id);
  if (draft?.revision !== revision) return yield* changed();
  return draft.document;
});

export const saveDraft = <Services>(readMedia: ReadMedia<Services>) =>
  Effect.fn("email.saveDraft")(function* ({
    expected,
    document,
  }: InputOf<typeof email, "save_draft">) {
    const { staff } = yield* Call;
    if (!staff) return yield* staffRefusal("invalid", forStaff.said("change.nobody"));
    yield* checkDraft(document);
    const { paths, available } = yield* draftPictures(readMedia, document);
    const missing = document.parts.findIndex((part) => !available(part));
    if (missing !== -1) return yield* unavailable(missing);
    const { sql } = yield* Database;
    const revision = crypto.randomUUID();
    const row = {
      revision,
      document: JSON.stringify(document),
      updated_by: staff.id,
      updated_at: yield* Clock.currentTimeMillis,
    };
    const id = expected?.id ?? crypto.randomUUID();
    if (expected === null) {
      yield* sql`INSERT INTO email_drafts ${sql.insert({ id, created_by: staff.id, ...row })}`;
    } else {
      const [saved] = yield* sql`UPDATE email_drafts SET ${sql.update(row)}
        WHERE id = ${id} AND revision = ${expected.revision} RETURNING id`;
      if (!saved) return yield* changed();
    }
    const files = yield* Files;
    yield* Effect.all(files.use({ collection, id }, [...paths.keys()]));
    return { id, revision };
  });

export const discardDraft = Effect.fn("email.discardDraft")(function* ({
  id,
  revision,
}: InputOf<typeof email, "discard_draft">) {
  const { sql } = yield* Database;
  const [removed] =
    yield* sql`DELETE FROM email_drafts WHERE id = ${id} AND revision = ${revision} RETURNING id`;
  if (!removed) return yield* changed();
  yield* (yield* Files).forget(collection, [id]);
});
