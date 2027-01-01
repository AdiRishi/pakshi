import type { Json } from "@repo/definition/wire";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books, type About } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import { doAt, newsJob } from "../jobs.ts";
import { refundsFor } from "../reading/refunds.ts";

export const newsKinds = [
  /** Money arrived, or a sale for nothing was saved. */
  "paid",
  /** They took a plan that starts when an older one ends. */
  "starts_later",
  "refunded",
  "transfer",
  "payment_failed",
  "charge_soon",
  /** The buyer has to pay this one through a link. */
  "to_pay",
  /** Staff wrote a bill, and the buyer gets its link. */
  "asked",
  "invoice_corrected",
  "bill_due",
  "on_a_break",
  "cancelled",
  "ended",
  /** The money came for something that is gone, and all of it goes back. */
  "came_too_late",
] as const;

/** Retries must use the same `once` values to avoid duplicate notifications. */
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
    readonly approval?: string | null;
    readonly removed?: Json;
    readonly disputed?: boolean;
    readonly mistaken?: boolean;
  },
) {
  const { payments } = yield* Books;
  const source = yield* payments.one(payment);
  if (!source) return yield* Effect.die(new Error(`There is no payment ${payment}.`));
  const progress = (yield* refundsFor([source]))(source);
  const refunded = source.refunded - progress.disputed;
  yield* announce("refunded", [request, payment], { payment }, { ...details, refunded, progress });
});
