import { day } from "@repo/definition/values";
import { ProviderUnclear, type Payouts, type Settled } from "@repo/payments/provider";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { StripeApi } from "./api.ts";
import { ours } from "./currencies.ts";
import { BalanceTransaction, FailedPayout, Payout } from "./objects.ts";

/** Each payout is a question of its own, so one run asks about so many, or more to get any further. */
const mostAtOnce = 10;
/** Stripe says that a bank has five working days to send a payout back, and some take longer. */
const failsWithin = 30 * day;

/** Stripe writes a day as its midnight in UTC. */
const dayOf = (arrival: number) => new Date(arrival * 1000).toISOString().slice(0, 10);

function settledIn(
  { id: payout, arrival_date }: typeof Payout.Type,
  { id, amount, fee, currency, description, source }: typeof BalanceTransaction.Type,
): Settled {
  const payment = source?.payment_intent ?? null;
  const isPayment = source?.object === "charge";
  const code = currency.toUpperCase();
  return {
    id,
    kind: payment === null ? "other" : isPayment ? "payment" : "back",
    payment,
    refund:
      payment === null || isPayment
        ? null
        : (source?.metadata?.["pakshi_refund"] ?? source?.id ?? null),
    amount: ours(amount, code),
    fee: ours(fee, code).minorUnits,
    title: payment === null ? description : null,
    payout: { id: payout, at: dayOf(arrival_date) },
  };
}

/** What was in the payouts that Stripe made by itself. https://docs.stripe.com/payouts/reconciliation */
export const payouts = (api: StripeApi) =>
  Effect.fn("Stripe.payouts")(function* ({
    since,
    beyond,
  }: {
    readonly since: Date;
    readonly beyond: Date;
  }) {
    const now = yield* Clock.currentTimeMillis;
    const all = yield* Stream.runCollect(
      api.list("payouts", Payout, {
        status: "paid",
        "arrival_date[gte]": Math.floor(since.getTime() / 1000),
      }),
    );
    const automatic = all
      .filter((one) => one.automatic)
      .toSorted((one, other) => one.arrival_date - other.arrival_date);
    // Those of one day stay together, because the next run begins with a day.
    const last =
      automatic.find(
        ({ arrival_date }, index) =>
          index >= mostAtOnce - 1 && arrival_date * 1000 > beyond.getTime(),
      )?.arrival_date ?? Infinity;
    const next = automatic.filter(({ arrival_date }) => arrival_date <= last);
    if (next.some(({ reconciliation_status }) => reconciliation_status !== "completed"))
      return yield* new ProviderUnclear({
        message: "Stripe has not reconciled all automatic payouts yet.",
        keyRefused: false,
      });
    const settled = yield* Effect.forEach(next, (payout) =>
      api
        .list("balance_transactions", BalanceTransaction, {
          payout: payout.id,
          "expand[]": "data.source",
        })
        .pipe(
          // The payout is among them too.
          Stream.filter(({ type }) => type !== "payout"),
          Stream.map((one) => settledIn(payout, one)),
          Stream.runCollect,
        ),
    );
    const failed = yield* Stream.runCollect(
      api.list("payouts", FailedPayout, {
        status: "failed",
        "arrival_date[gte]": Math.floor((since.getTime() - failsWithin) / 1000),
        "expand[]": "data.failure_balance_transaction",
      }),
    );
    return {
      settled: settled.flat(),
      failed: failed
        .filter(({ automatic: isAutomatic }) => isAutomatic)
        .map(
          ({
            id,
            amount,
            currency,
            arrival_date,
            failure_message,
            failure_balance_transaction: back,
          }) => ({
            id,
            amount: ours(amount, currency.toUpperCase()),
            paidOutAt: dayOf(arrival_date),
            at: back ? new Date(back.created * 1000) : null,
            said: failure_message ?? null,
          }),
        ),
      until: new Date(next.length < automatic.length ? last * 1000 : now),
    } satisfies Payouts;
  });
