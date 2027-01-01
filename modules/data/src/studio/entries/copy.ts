import { differsByLanguage, isSetBySite } from "@repo/definition";
import { withoutAmounts } from "@repo/definition/wire";
import { Call, Database, recorded, rowsOf, seesAmounts, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { goods } from "../../contract/goods.ts";
import type { StaffInput } from "../../contract/staff.ts";
import { copyDraft, newIds } from "../../publishing/copy-entry.ts";
import {
  emptyDraft,
  findRevision,
  storeDrafts,
  writeInto,
  type Draft,
} from "../../publishing/draft.ts";
import { refuseKeptFiles } from "../../publishing/files.ts";
import { valuesIn } from "../../publishing/values-in.ts";
import { forStaff } from "../../texts/staff/index.ts";
import { findForContent, mayDo, type Found } from "../find.ts";
import { describeDraft } from "./open.ts";

const readCopied = rowsOf(
  Schema.Struct({
    copied_from: Schema.NullOr(
      Schema.fromJsonString(Schema.Struct({ id: Schema.String, revision: Schema.String })),
    ),
  }),
);

/** The copy itself says what it was made from, also while it is in the bin. */
const evidenceOf = Effect.fnUntraced(function* ({
  collection,
  id,
  revision,
  copy,
}: StaffInput<"content.copy">) {
  const { sql } = yield* Database;
  return {
    other: forStaff.said("copy.other"),
    find: Effect.map(
      readCopied(
        sql`SELECT copied_from FROM pakshi_entries WHERE collection = ${collection} AND id = ${copy}`,
      ),
      ([found]) => {
        if (!found) return undefined;
        const from = found.copied_from;
        return from?.id === id && from.revision === revision ? "same" : "other";
      },
    ),
  } as const;
});

const isWritten = ({ languages }: Draft, language: string) =>
  Object.values(languages[language] ?? {}).some(
    (value) => value !== null && value !== "" && !(Array.isArray(value) && !value.length),
  );

/**
 * What a person could write into a new entry after reading the original: no field that the site hides or
 * sets, and only the languages that say something. Each value is checked as if they had typed it.
 */
const written = Effect.fnUntraced(function* ({ whole, seen }: Found, original: Draft) {
  const call = yield* Call;
  const { languages } = call.release.definition;
  const fields = Object.entries(seen.definition.fields).filter(([, field]) => !isSetBySite(field));
  const opened = yield* describeDraft(seen, original);
  let draft = emptyDraft;
  for (const { language, values } of opened.languages) {
    const isFirst = language === languages[0];
    if (!isFirst && !isWritten(original, language)) continue;
    const names = fields.flatMap(([name, field]) =>
      isFirst || differsByLanguage(field) ? [name] : [],
    );
    draft = yield* writeInto(
      whole,
      draft,
      {
        language,
        values: Object.fromEntries(
          names.map((name) => {
            const value = values[name] ?? null;
            return [name, seesAmounts(call) ? value : withoutAmounts(value)];
          }),
        ),
      },
      undefined,
      [valuesIn(whole, original, language, languages)],
    );
  }
  return draft;
});

const makeCopy = Effect.fnUntraced(function* (found: Found, input: StaffInput<"content.copy">) {
  const { whole } = found;
  const { collection, id, revision, copy } = input;
  const { draft: original } = yield* findRevision(input);
  const items = new Map<string, string>();
  const draft = copyDraft(whole, yield* written(found, original), newIds(items));
  yield* refuseKeptFiles(whole, copy, emptyDraft, draft);
  const { sql } = yield* Database;
  yield* storeDrafts(
    whole,
    [{ id: copy, draft }],
    [
      sql<object>`UPDATE pakshi_entries SET copied_from = ${JSON.stringify({ id, revision })}
        WHERE collection = ${collection} AND id = ${copy}`,
    ],
  );
  yield* tell(goods, "copied", { collection, id, copy, items: [...items] });
  return { id: copy };
});

/** Makes a draft of a new entry out of a draft, with all of its languages and what belongs to it. */
export const copyOfEntry = Effect.fnUntraced(function* (input: StaffInput<"content.copy">) {
  const found = yield* findForContent(input.collection);
  yield* mayDo(found.whole, "create");
  return yield* recorded({
    evidence: yield* evidenceOf(input),
    repeat: Effect.succeed({ id: input.copy }),
    perform: makeCopy(found, input),
  });
});
