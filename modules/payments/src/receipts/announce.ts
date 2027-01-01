import { exact } from "@repo/definition/numbers/server";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books, type About } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import { RecordName } from "../books/rows.ts";
import { doAt, newsJob } from "../jobs.ts";
import { RefundProgress, refundsFor } from "../reading/refunds.ts";

const Approval = Schema.NullOr(Schema.String);
/** Whoever tried to pay, who can be somebody else than the buyer. It goes when they are erased. */
const to = Schema.optionalKey(Schema.NullOr(Schema.String));

/** What happened, with what nobody can read from the payment or the subscription later. */
export const News = Schema.TaggedUnion({
  /** Money arrived, or a sale for nothing was saved. */
  paid: {},
  /** They took a plan that starts when an older one ends. */
  starts_later: {},
  refunded: {
    amount: Schema.Int,
    /** All that went back by then. */
    refunded: Schema.optionalKey(Schema.Int),
    progress: Schema.optionalKey(RefundProgress),
    approval: Schema.optionalKey(Approval),
    removed: Schema.optionalKey(Schema.Array(RecordName)),
    disputed: Schema.optionalKey(Schema.Boolean),
    /** There never was any money. */
    mistaken: Schema.optionalKey(Schema.Boolean),
  },
  transfer: {
    transfer: Schema.Struct({
      approval: Schema.String,
      reference: Schema.String,
      amount: Schema.Int,
      currency: Schema.String,
      at: Schema.Int,
    }),
  },
  payment_failed: {
    /** The first failure for this period. */
    first: Schema.optionalKey(Schema.Boolean),
    /** The day of a charge that the provider tries again by itself. */
    due: Schema.optionalKey(Schema.Int),
    to,
  },
  charge_soon: {},
  /** The buyer has to pay this one through a link. */
  to_pay: {},
  /** Staff wrote a bill, and the buyer gets its link. */
  asked: {},
  /** `correction` is the name that staff gave it. */
  invoice_corrected: { correction: Schema.String },
  bill_due: {},
  on_a_break: {},
  cancelled: {},
  ended: { removed: Schema.Array(RecordName) },
  /** The money came for something that is gone, and all of it goes back. */
  came_too_late: {
    amount: Schema.Int,
    /** Absent in news from before approvals had an ID. */
    approval: Schema.optionalKey(Approval),
    terms: Schema.NullOr(Schema.String),
    to,
  },
});
export type News = typeof News.Type;

/** Retries must use the same `once` values to avoid duplicate notifications. */
export const announce = Effect.fnUntraced(function* (
  { _tag: what, ...details }: News,
  once: readonly (string | number)[],
  { payment = null, subscription = null }: About,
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
  details: Omit<Extract<News, { _tag: "refunded" }>, "_tag" | "refunded" | "progress">,
) {
  const { payments } = yield* Books;
  const source = yield* payments.one(payment);
  if (!source) return yield* Effect.die(new Error(`There is no payment ${payment}.`));
  const progress = (yield* refundsFor([source]))(source);
  const refunded = exact(source.refunded).minus(progress.disputed).units;
  const news = { _tag: "refunded", ...details, refunded, progress } as const;
  yield* announce(news, [request, payment], { payment });
});
