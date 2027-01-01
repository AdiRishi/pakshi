import { exact } from "@repo/definition/numbers/server";
import { zoned } from "@repo/definition/time";
import { type Payouts, type Settled, ProviderUnclear } from "@repo/payments/provider";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { RazorpayApi } from "./api.ts";
import { ours } from "./currencies.ts";
import { Reconciled } from "./objects.ts";

const pageSize = 1000;
/** Razorpay answers for one day at a time, so one run asks about so many. That is always far enough. */
const mostDays = 10;

type Line = (typeof Reconciled.Type)["items"][number];

function settledIn(line: Line, payout: string, at: number): Settled {
  const { entity_id: id, type, debit, credit, fee, currency, description } = line;
  const kind =
    type === "payment" ? "payment" : type === "refund" || line.dispute_id ? "back" : "other";
  return {
    id,
    kind,
    payment: kind === "payment" ? id : kind === "back" ? line.payment_id : null,
    refund: kind === "back" ? (line.dispute_id ?? id) : null,
    // The fee is off already.
    amount: ours(exact(credit).minus(debit).plus(fee).units, currency),
    fee: ours(fee, currency).minorUnits,
    title: kind === "other" ? (description ?? type) : null,
    payout: {
      id: payout,
      at: new Date(at * 1000),
    },
  };
}

/** What was in the settlements of each day. https://razorpay.com/docs/api/settlements/fetch-recon */
export const payouts = (api: RazorpayApi) =>
  Effect.fn("Razorpay.payouts")(function* ({ since }: { readonly since: Date }) {
    const dayOf = (time: number) => zoned(time, "Asia/Kolkata").toPlainDate();
    const today = dayOf(yield* Clock.currentTimeMillis);
    const settled: Settled[] = [];
    let day = dayOf(since.getTime());
    for (
      let count = 0;
      count < mostDays && Temporal.PlainDate.compare(day, today) < 0;
      count += 1, day = day.add({ days: 1 })
    )
      for (let skip = 0; ; skip += pageSize) {
        const { items } = yield* api.get("settlements/recon/combined", Reconciled, {
          year: day.year,
          month: day.month,
          day: day.day,
          count: pageSize,
          skip,
        });
        for (const line of items) {
          if (line.settled_at === null) continue;
          const payout = line.settlement_utr || line.settlement_id;
          if (!payout)
            return yield* new ProviderUnclear({
              message: "Razorpay did not identify this settlement.",
              keyRefused: false,
            });
          settled.push(settledIn(line, payout, line.settled_at));
        }
        if (items.length < pageSize) break;
      }
    const until = day.toZonedDateTime("Asia/Kolkata").epochMilliseconds;
    // The reconciliation has no settlement that failed.
    return { settled, failed: [], until: new Date(until) } satisfies Payouts;
  });
