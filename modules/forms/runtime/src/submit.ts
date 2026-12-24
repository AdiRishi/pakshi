import type { Database, Limiter, Statement } from "@pakshi/runtime";
import type { Invocation } from "@pakshi/runtime";
import type { PublishedForm, SubmitInput, SubmitResult } from "@repo/forms-contract";
import { and, eq, exists, notExists, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { Deliveries } from "./deliveries.js";
import type { Questions } from "./questions.js";
import { hashKey, sameAnswers, signAnswers } from "./replay.js";
import { revisions, submissions, tombstones } from "./tables.js";
import { claim, missingFiles } from "./uploads.js";
import { validateAnswers } from "./validation.js";

export interface Visitor {
  readonly guest: string;
  /** Counts against the abuse limit. */
  readonly limitBy: string;
}

export function openSubmissions(
  { db, run, batch }: Database["Service"],
  limiter: Limiter["Service"],
  questions: Questions,
  deliveries: Deliveries,
) {
  /** An earlier attempt with this key decides the answer, whatever staff have published since. */
  const replay = Effect.fnUntraced(function* (
    form: string,
    { idempotencyKey, answers }: SubmitInput,
    guest: string,
    keyHash: string,
  ): Effect.fn.Return<SubmitResult | null, Error> {
    const [[saved], [deleted]] = yield* batch([
      db
        .select()
        .from(submissions)
        .where(and(eq(submissions.form, form), eq(submissions.idempotencyKey, idempotencyKey))),
      db
        .select()
        .from(tombstones)
        .where(and(eq(tombstones.form, form), eq(tombstones.keyHash, keyHash))),
    ]);
    const earlier = saved ?? deleted;
    if (!earlier) return null;
    const { receipt } = earlier;
    if (earlier.guest !== guest) return { status: "forbidden" };
    const same = saved
      ? sameAnswers(saved.answers, answers)
      : (yield* signAnswers(idempotencyKey, receipt, answers)) === deleted?.answersMac;
    return same ? { status: "accepted", receipt } : { status: "conflict" };
  });

  const current = Effect.fnUntraced(function* (
    form: string,
    revision: number,
  ): Effect.fn.Return<PublishedForm | SubmitResult, Error> {
    const published = yield* questions.get(form);
    if (!published) return { status: "invalid", errors: { form: "Unknown form." } };
    return published.revision === revision ? published : { status: "changed", form: published };
  });

  return Effect.fnUntraced(function* (
    form: string,
    input: SubmitInput,
    { guest, limitBy }: Visitor,
  ): Effect.fn.Return<SubmitResult, Error, Invocation> {
    const { revision, idempotencyKey, answers } = input;
    const keyHash = yield* hashKey(idempotencyKey);
    const earlier = yield* replay(form, input, guest, keyHash);
    if (earlier) return earlier;
    const published = yield* current(form, revision);
    if ("status" in published) return published;
    if (input.locale !== undefined && !published.locales?.includes(input.locale))
      return { status: "invalid", errors: { locale: "locale" } };
    const errors = validateAnswers(published.questions, answers);
    if (errors.size) return { status: "invalid", errors: Object.fromEntries(errors) };
    if (!(yield* limiter.allow("submit:" + limitBy))) return { status: "limited" };

    const fileAnswers = published.questions.flatMap(({ control, id }) =>
      control === "file" && Object.hasOwn(answers, id) ? [[id, answers[id]] as const] : [],
    );
    const files = { form, revision, guest, answers: Object.fromEntries(fileAnswers) };
    const receipt = crypto.randomUUID();
    const locale = input.locale ?? published.locales?.[0] ?? null;
    const submittedAt = yield* Clock.currentTimeMillis;
    const accepted = db
      .select({ found: sql`1` })
      .from(submissions)
      .where(eq(submissions.receipt, receipt));
    const followUp: Statement[] = [...(yield* deliveries.start(receipt, exists(accepted)))];
    if (fileAnswers.length) followUp.push(claim(db, files, receipt, exists(accepted)));
    const [inserted] = yield* batch([
      db
        .insert(submissions)
        .select(
          sql`SELECT ${receipt}, ${form}, ${revision}, ${idempotencyKey}, ${guest},
              ${JSON.stringify(answers)}, ${submittedAt}, ${locale}, 0, 0
            WHERE ${revision} = (SELECT max(${revisions.revision}) FROM ${revisions}
                WHERE ${revisions.form} = ${form})
              AND ${notExists(
                db
                  .select({ found: sql`1` })
                  .from(tombstones)
                  .where(and(eq(tombstones.form, form), eq(tombstones.keyHash, keyHash))),
              )}
              AND NOT EXISTS (${missingFiles(files)})`,
        )
        .onConflictDoNothing()
        .returning({ receipt: submissions.receipt }),
      ...followUp,
    ]);
    if (inserted.length) return { status: "accepted", receipt };

    // Something changed after the checks above. Say what.
    const concurrent = yield* replay(form, input, guest, keyHash);
    if (concurrent) return concurrent;
    const changed = yield* current(form, revision);
    if ("status" in changed) return changed;
    const missing = yield* run(db.all<{ question: string }>(missingFiles(files)));
    return {
      status: "invalid",
      errors: Object.fromEntries(missing.map(({ question }) => [question, "file"])),
    };
  });
}
