import { Call, Database, isOneOf, rowsOf, staffRefusal, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { DataInput } from "../contract/index.ts";
import type { StaffInput } from "../contract/staff.ts";
import { Question } from "../contract/staff/records.ts";
import { findForRecords, mayDo } from "../studio/find.ts";
import { forStaff } from "../texts/staff/index.ts";

const Questions = Schema.fromJsonString(Schema.Array(Question));
const writeQuestions = Schema.encodeSync(Questions);
const Asked = Schema.Struct({
  form: Schema.String,
  questions: Questions,
  revision: Schema.String,
});

const readAsked = rowsOf(Asked);

/** What staff ask in these forms. A form without questions isn't in it. */
const readQuestions = Effect.fnUntraced(function* (forms: readonly string[]) {
  const { sql } = yield* Database;
  const rows = yield* readAsked(sql`SELECT form, questions, revision FROM pakshi_questions
    WHERE ${isOneOf(sql, "form", forms)}`);
  return new Map(rows.map((row) => [row.form, row]));
});

/** The questions that a page shows, for the site and for a browser. */
export const questionsOf = Effect.fnUntraced(function* ({ forms }: DataInput<"forms.questions">) {
  const { collections } = (yield* Call).release.definition;
  const found = yield* readQuestions(forms.filter((form) => collections[form]?.staffQuestions));
  return Object.fromEntries(
    forms.map((form) => {
      const saved = found.get(form);
      const questions = saved?.questions.map((question) => ({
        ...question,
        revision: saved.revision,
      }));
      return [form, questions ?? []];
    }),
  );
});

export const openQuestions = Effect.fnUntraced(function* ({
  collection: form,
}: StaffInput<"records.questions">) {
  yield* mayDo((yield* findForRecords(form)).whole, "changeQuestions");
  const found = (yield* readQuestions([form])).get(form);
  return { questions: found?.questions ?? [], revision: found?.revision ?? null };
});

/**
 * Replaces the questions. What visitors have answered keeps the words of its question, so nothing
 * that is saved depends on this list.
 */
export const saveQuestions = Effect.fnUntraced(function* ({
  collection: form,
  questions,
  revision,
}: StaffInput<"records.save_questions">) {
  const { sql } = yield* Database;
  const { whole } = yield* findForRecords(form);
  yield* mayDo(whole, "changeQuestions");
  const { name } = whole;
  const next = crypto.randomUUID();
  const text = writeQuestions(questions);
  yield* transaction(
    Effect.gen(function* () {
      const found = (yield* readQuestions([name])).get(name);
      if ((found?.revision ?? null) !== revision)
        return yield* staffRefusal("condition", forStaff.said("questions.changed"), {
          collection: name,
        });
      yield* sql`INSERT INTO pakshi_questions (form, questions, revision)
        VALUES (${name}, ${text}, ${next})
        ON CONFLICT (form) DO UPDATE SET questions = excluded.questions,
          revision = excluded.revision`;
    }),
  );
  return { revision: next };
});
