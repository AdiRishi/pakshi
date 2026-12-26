import { AfterDeleting, deletedRecords, NeededUntil, stillGoing } from "@repo/data";
import { Call, Database, Jobs } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { sweepJob } from "../jobs.ts";

/**
 * What happens to money when a record goes, whoever deletes it. In the same batch its open bills
 * close and its subscriptions are over, so that nobody can pay for it a moment later. The job does
 * the rest: it ends access, tells the site and closes the pages that are still open.
 */
const afterDeleting = Layer.effect(
  AfterDeleting,
  Effect.map(Effect.all([Database, Jobs]), ([{ sql }, jobs]) => {
    const isGone = (collection: string, id: string) =>
      sql.unsafe<object>(`(${collection}, ${id}) IN ${deletedRecords}`);
    return Effect.gen(function* () {
      if (!(yield* Call).release.definition.payments) return [];
      const now = yield* Clock.currentTimeMillis;
      return [
        sql<object>`DELETE FROM payments_gone`,
        sql.unsafe<object>(`INSERT INTO payments_gone SELECT DISTINCT collection, id
          FROM ${deletedRecords}`),
        sql<object>`UPDATE payments SET state = 'closed', closed_because = 'record_deleted',
          version = version + 1
          WHERE state IN ('open', 'waiting', 'processing') AND ${isGone("for_collection", "for_id")}`,
        sql<object>`UPDATE payments_attempts SET look_at = ${now} WHERE look_at > ${now}
          AND payment_id IN (SELECT id FROM payments
            WHERE state = 'closed' AND ${isGone("for_collection", "for_id")})`,
        sql<object>`UPDATE payments_subscriptions SET state = 'ended', ended_because = 'removed',
          ended_at = ${now}, next_at = ${now}, changing = NULL, version = version + 1
          WHERE state IN ('active', 'waiting') AND ${isGone("record_collection", "record_id")}`,
        sql<object>`DELETE FROM payments_created WHERE ${isGone("collection", "record_id")}`,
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
export const afterDeletingLayer = Layer.merge(afterDeleting, neededUntil);
