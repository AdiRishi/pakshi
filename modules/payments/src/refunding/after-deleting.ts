import { AfterDeleting, deletedRecords, NeededUntil, stillGoing } from "@repo/data";
import { Call, Jobs } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Books } from "../books/books.ts";
import { sweepJob } from "../jobs.ts";

/**
 * What happens to money when a record goes, whoever deletes it. At the same moment its open bills
 * close and its subscriptions are over, so that nobody can pay for it a moment later. The job does
 * the rest: it ends access, tells the site and closes the pages that are still open.
 */
const afterDeleting = Layer.effect(
  AfterDeleting,
  Effect.map(Effect.all([Books, Jobs]), ([books, jobs]) => {
    const { sql, payments, subscriptions, attempts } = books;
    const isGone = (collection: string, id: string) =>
      sql.unsafe<object>(`(${collection}, ${id}) IN ${deletedRecords}`);
    return Effect.gen(function* () {
      if (!(yield* Call).release.definition.payments) return [];
      const now = yield* Clock.currentTimeMillis;
      return [
        payments.closeAll(
          sql`state IN ('open', 'waiting', 'processing') AND ${isGone("for_collection", "for_id")}`,
          "record_deleted",
        ),
        attempts.updateAll(
          sql`look_at > ${now} AND payment_id IN (SELECT id FROM payments
            WHERE state = 'closed' AND ${isGone("for_collection", "for_id")})`,
          { lookAt: now },
        ),
        subscriptions.endAll(
          sql`state IN ('active', 'waiting') AND ${isGone("record_collection", "record_id")}`,
          "removed",
          now,
        ),
        sql`DELETE FROM payments_created WHERE ${isGone("collection", "record_id")}`,
        yield* jobs.save(sweepJob, {}, { key: "soon" }),
      ];
    });
  }),
);

/**
 * A plan that runs and money that is on its way need their record until they are over. A payment that
 * somebody began and left counts from when it began, because it can stay open for ever.
 */
const neededUntil = Layer.succeed(NeededUntil, (collection, id) => {
  const latest = (from: string, ends: string) => `coalesce((SELECT max(${ends}) FROM ${from}), 0)`;
  return `max(
    ${latest(
      `payments_subscriptions WHERE record_collection = ${collection} AND record_id = ${id}`,
      `CASE WHEN state IN ('active', 'waiting') THEN ${stillGoing} ELSE coalesce(ended_at, paid_until) END`,
    )},
    ${latest(
      `payments WHERE for_collection = ${collection} AND for_id = ${id}`,
      `CASE WHEN state IN ('waiting', 'processing') THEN ${stillGoing}
        ELSE coalesce(paid_at, cancelled_at, created_at) END`,
    )})`;
});

/** What records mean for money, for the data module, which knows nothing of payments. */
export const afterDeletingLayer = Layer.merge(
  afterDeleting.pipe(Layer.provide(Books.layer)),
  neededUntil,
);
