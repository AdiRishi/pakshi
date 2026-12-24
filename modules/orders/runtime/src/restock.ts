import type { QuoteSource } from "@pakshi/payment-service";
import { defineJob, type Database, type Jobs } from "@pakshi/runtime";
import { StockRestoration } from "@repo/orders-contract";
import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { owesGoods, type Records } from "./records.js";
import { actions, orders } from "./tables.js";

/** Takes back into stock whatever an order still owes the shelf. */
export const Restock = defineJob("restock", Schema.Struct({ orderId: Schema.String }));

const Restoration = Schema.fromJsonString(StockRestoration);
const decodeRestoration = Schema.decodeUnknownSync(Restoration);
export const encodeRestoration = Schema.encodeSync(Restoration);

/** One key for each order, so goods that can't go back are one failure in Activity. */
export const saveRestock = (jobs: Jobs["Service"], orderId: string) =>
  jobs.save(Restock, { orderId }, { key: orderId });

export function openRestock(
  { db, run, batch }: Database["Service"],
  jobs: Jobs["Service"],
  { find }: Records,
  source: (module: string) => QuoteSource | null,
) {
  /** Safe to repeat. While the module that counts the goods is switched off, they wait. */
  const restock = Effect.fnUntraced(function* (orderId: string) {
    const order = yield* find(eq(orders.orderId, orderId));
    const stock = order?.terms.stockedBy ? source(order.terms.stockedBy) : null;
    if (!stock) return;
    const rows = yield* run(
      db
        .select({ revision: actions.revision, restore: actions.restore })
        .from(actions)
        .where(
          and(eq(actions.orderId, orderId), isNotNull(actions.restore), isNull(actions.restoredAt)),
        )
        .orderBy(asc(sql`rowid`)),
    );
    let failure: Error | undefined;
    for (const { revision, restore } of rows) {
      const { reference, idempotencyKey, reason, lines } = decodeRestoration(restore);
      const taken = yield* Effect.result(
        stock.restock({ quoteId: reference, idempotencyKey, reason, lines }),
      );
      // One return that fails must not keep the others off the shelf.
      if (Result.isFailure(taken)) failure = taken.failure;
      else
        yield* run(
          db
            .update(actions)
            .set({ restoredAt: yield* Clock.currentTimeMillis })
            .where(and(eq(actions.orderId, orderId), eq(actions.revision, revision))),
        );
    }
    if (failure) return yield* Effect.fail(failure);
    yield* run(db.update(orders).set({ failedJob: null }).where(eq(orders.orderId, orderId)));
  });

  /** The notice can come after another job has finished the work. Then nothing has failed. */
  const gaveUp = (orderId: string, failedJob: string) =>
    run(
      db.run(sql`UPDATE ${orders} SET failed_job = ${failedJob}
        WHERE order_id = ${orderId} AND ${owesGoods}`),
    );

  /** Tries a return that failed for good again. `false` if none has, or if a retry is running. */
  const retry = Effect.fnUntraced(function* (orderId: string) {
    const failedJob = (yield* find(eq(orders.orderId, orderId)))?.failedJob;
    if (!failedJob) return false;
    const [taken] = yield* run(
      db
        .update(orders)
        .set({ failedJob: null })
        .where(and(eq(orders.orderId, orderId), eq(orders.failedJob, failedJob)))
        .returning({ orderId: orders.orderId }),
    );
    if (!taken) return false;
    return yield* Effect.tapError(jobs.retry(failedJob, Restock, { orderId }), () =>
      gaveUp(orderId, failedJob),
    );
  });

  /** Starts every return that waits for a module, or whose job was lost. */
  const resume = Effect.gen(function* () {
    for (let after = ""; ;) {
      const rows = yield* run(
        db.all<{ orderId: string }>(sql`SELECT order_id AS orderId FROM ${orders}
          WHERE order_id > ${after} AND failed_job IS NULL AND ${owesGoods}
          ORDER BY order_id LIMIT 100`),
      );
      const [first, ...others] = yield* Effect.forEach(rows, ({ orderId }) =>
        jobs.saveIfLost(Restock, { orderId }, orderId),
      );
      if (!first) return;
      yield* batch([first, ...others]);
      after = rows.at(-1)?.orderId ?? after;
    }
  });

  return { restock, gaveUp, retry, resume };
}
