import type { Payouts, Settled } from "@repo/payments/provider";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { RazorpayApi } from "./api.ts";
import { ours } from "./currencies.ts";
import { Reconciled } from "./objects.ts";

const pageSize = 1000;
/** Razorpay answers for one day at a time, so one run asks about so many. That is always far enough. */
const mostDays = 10;

type Line = (typeof Reconciled.Type)["items"][number];

function settledIn(line: Line): readonly Settled[] {
  const { entity_id: id, type, debit, credit, fee, currency, description, settled_at } = line;
  if (settled_at === null) return [];
  const kind = type === "payment" ? "payment" : type === "refund" ? "back" : "other";
  return [
    {
      id,
      kind,
      payment: kind === "payment" ? id : kind === "back" ? line.payment_id : null,
      refund: kind === "back" ? id : null,
      // The fee is off already.
      amount: ours(credit - debit + fee, currency),
      fee: ours(fee, currency).minorUnits,
      title: kind === "other" ? (description ?? type) : null,
      payout: {
        id: line.settlement_utr ?? line.settlement_id ?? "",
        at: new Date(settled_at * 1000),
      },
    },
  ];
}

/** What was in the settlements of each day. https://razorpay.com/docs/api/settlements/fetch-recon */
export const payouts = (api: RazorpayApi) =>
  Effect.fn("Razorpay.payouts")(function* ({ since }: { readonly since: Date }) {
    const dayOf = (time: number) =>
      Temporal.Instant.fromEpochMilliseconds(time).toZonedDateTimeISO("Asia/Kolkata").toPlainDate();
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
        settled.push(...items.flatMap(settledIn));
        if (items.length < pageSize) break;
      }
    const until = day.toZonedDateTime("Asia/Kolkata").epochMilliseconds;
    return { settled, until: new Date(until) } satisfies Payouts;
  });
