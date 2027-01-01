import { type Fields, sentByVisitors } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { refuseProblems, textIn } from "@repo/fields";
import { Call, measure, Refusal, type Problem as RefusedInput } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { readFields } from "../actions/fill-in.ts";
import type { Question } from "../contract/staff/records.ts";
import type { Collection } from "../schema/layout.ts";
import { readNew } from "../writing/read-values.ts";
import { write } from "../writing/write.ts";
import { answerPrefix, inputsFor, readForm, unknownInputs } from "./read-form.ts";
import { replyLater } from "./reply.ts";

/** Reads the answers to the questions of staff. Each keeps its question as the visitor saw it. */
const readAnswers = Effect.fnUntraced(function* (
  form: FormData,
  questions: readonly Question[],
  locale: string,
) {
  const { timeZone } = (yield* Call).release.definition;
  const fields: Fields = Object.fromEntries(
    questions.map(({ id, field }) => [`${answerPrefix}${id}`, field]),
  );
  const { values } = readForm(form, fields, { timeZone, locale });
  const { stored, problems } = yield* readFields(fields, values);
  const words = { timeZone, nameOf: () => undefined };
  const answers = Object.entries(fields).flatMap(([name, field]): Json[] => {
    const answer = textIn(name, field, stored, words);
    return answer ? [{ id: name, question: field.label ?? name, answer }] : [];
  });
  return { answers, problems, names: Object.keys(fields) };
});

/** Saves what a visitor sent, or refuses it with a problem for each input that is wrong. */
export const submit = Effect.fn("forms.submit")(function* (
  collection: Collection,
  questions: readonly Question[],
  form: FormData,
  {
    language,
    locale,
  }: {
    /** Of the visitor, for the reply that they get. */
    readonly language: string;
    /** Of the page with the form, for the numbers in it. */
    readonly locale: string;
  },
) {
  const { name, definition } = collection;
  const call = yield* Call;
  const { timeZone } = call.release.definition;
  const fields = sentByVisitors(definition.fields);
  const { values, files } = readForm(form, fields, { timeZone, locale });
  const { answers, problems, names } = yield* readAnswers(form, questions, locale);
  const wrong = [...unknownInputs(form, [...inputsFor(fields), ...names]), ...problems];
  const id = crypto.randomUUID();
  const all = definition.staffQuestions ? { ...values, answers } : values;

  // Pakshi saves the answers. A visitor can't write to a form in any other way.
  const withFiles = Effect.provideService(Call, { ...call, actor: "business", files });
  if (!wrong.length) {
    const replies = yield* replyLater(collection, id, language);
    yield* write(
      { changes: [{ change: "create", collection: name, id, values: all }] },
      Effect.all(replies).pipe(
        Effect.andThen(measure({ kind: "form.submitted", form: name, submission: id })),
        Effect.provideService(Call, call),
      ),
      { checkIn: language },
    ).pipe(withFiles);
    return;
  }
  // Nothing is saved, but the visitor hears about all mistakes at once.
  const others = yield* readNew(collection, { id, values: all, accountId: null }).pipe(
    withFiles,
    Effect.as<readonly RefusedInput[]>([]),
    Effect.catchTag("Refusal", (refusal) => Effect.succeed(refusal.problems ?? [])),
  );
  return yield* refuseProblems(name, wrong).pipe(
    Effect.catchTag("Refusal", (refusal) =>
      Effect.fail(
        new Refusal({
          code: refusal.code,
          message: refusal.message,
          problems: [...others, ...(refusal.problems ?? [])],
        }),
      ),
    ),
  );
});
