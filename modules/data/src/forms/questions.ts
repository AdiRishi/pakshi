import { Database, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import type { DataInput } from "../contract/index.ts";
import type { StaffInput } from "../contract/staff.ts";
import { Question } from "../contract/staff/records.ts";
import { orRefuse, refuseIf } from "../refusals.ts";
import { findForRecords, mayDo } from "../studio/find.ts";

const Questions = Schema.fromJsonString(Schema.Array(Question));
const writeQuestions = Schema.encodeSync(Questions);
const Asked = Schema.Struct({
  form: Schema.String,
  questions: Questions,
  revision: Schema.String,
});

/** What staff ask in these forms. A form without questions isn't in it. */
const readQuestions = Effect.fnUntraced(function* (forms: readonly string[]) {
  const { sql } = yield* Database;
  const rows = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Asked,
    execute: () => sql`SELECT form, questions, revision FROM pakshi_questions
      WHERE form IN (SELECT value FROM json_each(${JSON.stringify(forms)}))`,
  })().pipe(Effect.catchTag("SchemaError", Effect.die));
  return new Map(rows.map((row) => [row.form, row]));
});

/** The questions that a page shows, for the site and for a browser. */
export const questionsOf = Effect.fnUntraced(function* ({ forms }: DataInput<"forms.questions">) {
  const found = yield* readQuestions(forms);
  return Object.fromEntries(forms.map((form) => [form, found.get(form)?.questions ?? []]));
});

export const openQuestions = Effect.fnUntraced(function* ({
  collection: form,
}: StaffInput<"records.questions">) {
  yield* mayDo(yield* findForRecords(form), "changeQuestions");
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
  const { sql, batch } = yield* Database;
  const refuse = yield* refuseIf;
  const { name } = yield* findForRecords(form).pipe(
    Effect.tap((collection) => mayDo(collection, "changeQuestions")),
  );
  const next = crypto.randomUUID();
  const text = writeQuestions(questions);
  yield* batch([
    refuse(
      staffRefusal(
        "condition",
        {
          en: "Somebody else has changed the questions in the meantime. Open them again.",
          fr: "Quelqu'un d'autre a modifié les questions entre-temps. Ouvrez-les à nouveau.",
        },
        { collection: name },
      ),
      `SELECT 1 WHERE ? IS NOT (SELECT revision FROM pakshi_questions WHERE form = ?)`,
      [revision, name],
    ),
    sql`INSERT INTO pakshi_questions (form, questions, revision) VALUES (${name}, ${text}, ${next})
      ON CONFLICT (form) DO UPDATE SET questions = excluded.questions, revision = excluded.revision`,
  ]).pipe(Effect.catchTag("RuleBroken", orRefuse));
  return { revision: next };
});
