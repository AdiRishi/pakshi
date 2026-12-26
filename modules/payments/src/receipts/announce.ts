import type { Json } from "@repo/definition/wire";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books, type About } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import { doAt, newsJob } from "../jobs.ts";
import { takenOutside } from "../rules/money.ts";

export const newsKinds = [
  /** Money arrived, or a sale for nothing was saved. */
  "paid",
  /** They took a plan that starts when an older one ends. */
  "starts_later",
  "refunded",
  "payment_failed",
  /** Their card is charged in a week. */
  "charge_soon",
  /** The buyer has to pay this one through a link. */
  "to_pay",
  /** Staff wrote a bill, and the buyer gets its link. */
  "asked",
  /** Its invoice was wrong, and there is a new one. */
  "invoice_corrected",
  /** It is the last day for such a bill. */
  "bill_due",
  /** Staff paused it for a while. */
  "on_a_break",
  "cancelled",
  "ended",
  /** The money came for something that is gone, and all of it goes back. */
  "came_too_late",
] as const;

/**
 * Saves that the site or the buyer has something to hear, and the job that tells them. `once` names
 * the occasion, so that they hear of it a single time.
 */
export const announce = Effect.fnUntraced(function* (
  what: (typeof newsKinds)[number],
  once: readonly (string | number)[],
  { payment = null, subscription = null }: About,
  details: Json = {},
) {
  const { sql } = yield* Books;
  const id = yield* nameFor("news", what, ...once);
  yield* sql`INSERT INTO payments_news (id, what, payment_id, subscription_id, details, created_at)
      VALUES (${id}, ${what}, ${payment}, ${subscription}, ${JSON.stringify(details)},
        ${yield* Clock.currentTimeMillis}) ON CONFLICT DO NOTHING`;
  yield* doAt(newsJob, id);
});

/** A second refund can arrive before the job for the first one runs. */
export const announceRefund = Effect.fnUntraced(function* (
  request: string,
  payment: string,
  details: {
    readonly amount: number;
    readonly removed?: Json;
    readonly disputed?: boolean;
    readonly mistaken?: boolean;
  },
) {
  const { sql, payments, refunds } = yield* Books;
  const source = yield* payments.one(payment);
  if (!source) return yield* Effect.die(new Error(`There is no payment ${payment}.`));
  const disputes = yield* refunds.find(sql`attempt_id = ${source.paidBy} AND kind = 'dispute'`);
  const refunded = source.refunded - takenOutside(disputes);
  yield* announce("refunded", [request, payment], { payment }, { ...details, refunded });
});
