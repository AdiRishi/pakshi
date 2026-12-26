import type { RecordName } from "@repo/data/contract";
import { Call, Jobs, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { areAmong } from "../books/about-records.ts";
import { Books } from "../books/books.ts";
import { sweepJob } from "../jobs.ts";

interface Names {
  readonly records: readonly RecordName[];
}

/**
 * What happens to money when records go, whoever deletes them. At the same moment their open bills
 * close and their subscriptions are over, so that nobody can pay for them a moment later. The job
 * does the rest: it ends access, tells the site and closes the pages that are still open.
 */
export const closeForRecords = Effect.fnUntraced(function* ({ records: names }: Names) {
  if (!(yield* Call).release.definition.payments) return;
  const { sql, payments, subscriptions, attempts } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const isFor = areAmong(sql, ["for_collection", "for_id"], names);
  yield* payments.closeAll(
    sql`state IN ('open', 'waiting', 'processing') AND ${isFor}`,
    "record_deleted",
  );
  yield* attempts.updateAll(
    sql`look_at > ${now} AND payment_id IN (SELECT id FROM payments
      WHERE state = 'closed' AND ${isFor})`,
    { lookAt: now },
  );
  yield* subscriptions.endAll(
    sql`state IN ('active', 'waiting')
      AND ${areAmong(sql, ["record_collection", "record_id"], names)}`,
    "removed",
    now,
  );
  yield* sql`DELETE FROM payments_created
    WHERE ${areAmong(sql, ["collection", "record_id"], names)}`;
  yield* yield* (yield* Jobs).save(sweepJob, {}, { key: "soon" });
});

const readNeeded = rowsOf(
  Schema.Struct({
    collection: Schema.String,
    id: Schema.String,
    is_running: Schema.BooleanFromBit,
    until: Schema.Int,
  }),
);

/**
 * A plan that runs and money that is on its way need their record until they are over. A payment that
 * somebody began and left counts from when it began, because it can stay open for ever.
 */
export const whenPaidFor = Effect.fnUntraced(function* ({ records: names }: Names) {
  const { sql } = yield* Books;
  const rows = yield* readNeeded(sql`
    SELECT record_collection AS collection, record_id AS id,
      max(state IN ('active', 'waiting') AND (times IS NULL OR times_paid < times)) AS is_running,
      max(coalesce(ended_at, paid_until)) AS until
    FROM payments_subscriptions
    WHERE ${areAmong(sql, ["record_collection", "record_id"], names)} GROUP BY 1, 2
    UNION ALL
    SELECT for_collection, for_id, max(state IN ('waiting', 'processing')),
      max(coalesce(paid_at, cancelled_at, created_at))
    FROM payments WHERE ${areAmong(sql, ["for_collection", "for_id"], names)} GROUP BY 1, 2`);
  return rows.map(({ collection, id, is_running, until }) => ({
    collection,
    id,
    until: is_running ? null : until,
  }));
});
