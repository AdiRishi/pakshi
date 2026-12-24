import { defineJob, type Database, type Jobs } from "@pakshi/runtime";
import type { Retention } from "@repo/forms-contract";
import { and, eq, exists, inArray, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Questions } from "./questions.js";
import { hashKey, signAnswers } from "./replay.js";
import { deliveries, retention, submissions, tombstones, uploads } from "./tables.js";

type Days = Retention["days"];
type Submission = typeof submissions.$inferSelect;
const day = 86_400_000;
const batchSize = 25;

/** Deletes the files of erased requests at once, so a backup rarely contains one. */
export const DeleteFiles = defineJob("delete-files", Schema.Null);

export function openRetention(
  { db, run, batch }: Database["Service"],
  jobs: Jobs["Service"],
  questions: Questions,
) {
  const get = Effect.fnUntraced(function* (
    form: string,
  ): Effect.fn.Return<Retention | null, Error> {
    if (!questions.has(form)) return null;
    const [found] = yield* run(db.select().from(retention).where(eq(retention.form, form)));
    return { days: found?.days ?? null };
  });

  const set = Effect.fnUntraced(function* (form: string, days: Days, previous: Days) {
    if (!questions.has(form)) return false;
    if (days === null) {
      if (previous !== null)
        yield* run(
          db.delete(retention).where(and(eq(retention.form, form), eq(retention.days, previous))),
        );
      return (yield* get(form))?.days === null;
    }
    const saved = yield* run(
      db
        .insert(retention)
        .select(
          sql`SELECT ${form}, ${days} WHERE (SELECT ${retention.days} FROM ${retention}
            WHERE ${retention.form} = ${form}) IS ${previous}`,
        )
        .onConflictDoUpdate({ target: retention.form, set: { days } })
        .returning({ days: retention.days }),
    );
    return saved.length > 0;
  });

  const due = (now: number) =>
    sql`${submissions.submittedAt} <= ${now} - ${retention.days} * ${day}`;

  /** Erases submissions. `now` leaves out any that are no longer due when the batch commits. */
  const erase = Effect.fnUntraced(function* (rows: readonly Submission[], now?: number) {
    if (!rows.length) return 0;
    const signed = yield* Effect.forEach(rows, ({ receipt, idempotencyKey, answers }) =>
      Effect.all({
        receipt: Effect.succeed(receipt),
        keyHash: hashKey(idempotencyKey),
        answersMac: signAnswers(idempotencyKey, receipt, answers),
      }),
    );
    const erased = db
      .select({ receipt: tombstones.receipt })
      .from(tombstones)
      .where(
        sql`${tombstones.receipt} IN (SELECT value ->> 'receipt'
          FROM json_each(${JSON.stringify(signed)}))`,
      );
    const stillDue =
      now === undefined
        ? undefined
        : exists(
            db
              .select({ found: sql`1` })
              .from(retention)
              .where(and(eq(retention.form, submissions.form), due(now))),
          );
    const [kept] = yield* batch([
      db
        .insert(tombstones)
        .select(
          sql`SELECT ${submissions.receipt}, ${submissions.form}, b.value ->> 'keyHash',
              ${submissions.guest}, b.value ->> 'answersMac', ${submissions.submittedAt}
            FROM json_each(${JSON.stringify(signed)}) AS b
              JOIN ${submissions} ON ${submissions.receipt} = b.value ->> 'receipt'
            WHERE ${stillDue ?? sql`1`}`,
        )
        .returning({ receipt: tombstones.receipt }),
      db
        .update(uploads)
        .set({ receipt: null, expiresAt: 0, status: "discarding", filename: "" })
        .where(inArray(uploads.receipt, erased)),
      db.delete(deliveries).where(inArray(deliveries.receipt, erased)),
      db.delete(submissions).where(inArray(submissions.receipt, erased)),
      yield* jobs.save(DeleteFiles, null),
    ]);
    return kept.length;
  });

  const remove = Effect.fnUntraced(function* (receipt: string) {
    const rows = yield* run(db.select().from(submissions).where(eq(submissions.receipt, receipt)));
    return (yield* erase(rows)) === 1;
  });

  /** Erases every submission kept for longer than its form allows. */
  const expire = Effect.fnUntraced(function* () {
    const now = yield* Clock.currentTimeMillis;
    for (;;) {
      const rows = yield* run(
        db
          .select({ submission: submissions })
          .from(retention)
          // SQLite keeps the order of a cross join. Otherwise it reads every submission first.
          .crossJoin(submissions)
          .where(and(eq(submissions.form, retention.form), due(now)))
          .limit(batchSize),
      );
      yield* erase(
        rows.map(({ submission }) => submission),
        now,
      );
      if (rows.length < batchSize) return;
    }
  });

  return { get, set, remove, expire };
}
