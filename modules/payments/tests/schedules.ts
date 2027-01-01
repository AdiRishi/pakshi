import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import {
  ProviderRefused,
  type ProviderSchedules,
  ProviderUnclear,
  type Refund,
  type Schedule,
  type ScheduledPayment,
} from "../src/provider/index.ts";
import { browserOf } from "./people.ts";
import { openSite } from "./site.ts";
import { at, club } from "./subscriptions.ts";

export const april = at("2027-04-10T08:00");
export const may = at("2027-05-10T08:00");
export const paid = {
  state: "paid",
  starts: new Date(april),
  until: new Date(may),
  amount: { minorUnits: 1200, currency: "GBP" },
  at: new Date(april),
  reference: "payment-april",
} as const;

/** A provider that owns the schedule and the retries of each membership. */
export async function openScheduledSchool(onStart?: (id: string) => Promise<void>) {
  const bank = {
    series: new Map<string, Schedule>(),
    payments: new Map<number, ScheduledPayment>(),
    stopped: new Set<string>(),
    cannotStop: false,
    unreadableInvoice: false,
    refunds: new Map<string, Refund>(),
    refuseStart: false,
    loseStart: false,
    loseStop: false,
    payOnClose: false,
    eligible: true,
  };
  const lost = new ProviderUnclear({ message: "Connection lost", keyRefused: false });
  /** A provider has no invoice for a period that hasn't begun. */
  const invoiceOf = (due: number) =>
    Effect.map(Clock.currentTimeMillis, (now) =>
      due <= now ? (bank.payments.get(due) ?? null) : null,
    );
  const schedules: ProviderSchedules = {
    supports: ({ amount }) => bank.eligible && amount.currency === "GBP",
    start: (schedule) =>
      Effect.gen(function* () {
        if (bank.refuseStart) return yield* new ProviderRefused({ message: "Mandate declined" });
        if (onStart) yield* Effect.promise(() => onStart(schedule.id));
        bank.series.set(schedule.id, schedule);
        if (bank.loseStart) return yield* lost;
        return `series-${schedule.id}`;
      }),
    read: ({ id, due }) =>
      Effect.gen(function* () {
        if (bank.unreadableInvoice)
          return yield* new ProviderUnclear({
            message: "Unexpected invoice lines",
            keyRefused: false,
          });
        if (!bank.series.has(id)) return null;
        return {
          state: bank.stopped.has(`series-${id}`) ? "stopped" : "active",
          reference: `series-${id}`,
          payment: yield* invoiceOf(due.getTime()),
        };
      }),
    stop: (reference) =>
      Effect.gen(function* () {
        if (bank.cannotStop) return yield* lost;
        bank.stopped.add(reference);
        if (bank.loseStop) return yield* lost;
        if ((yield* invoiceOf(april))?.state === "retrying") {
          if (bank.payOnClose) bank.payments.set(april, paid);
          else bank.payments.delete(april);
        }
      }),
  };
  const site = await openSite({
    bankIs: {
      schedules,
      refund: (refund) =>
        Effect.gen(function* () {
          if (refund.payment !== paid.reference)
            return yield* new ProviderRefused({ message: "Wrong payment" });
          bank.refunds.set(refund.id, refund);
          return { state: "done", amount: refund.amount, at: new Date(april) } as const;
        }),
    },
  });
  const asha = browserOf(site, "asha");
  const join = async () => {
    await asha.buy(club);
    const [plan] = await asha.plans();
    if (!plan) throw new Error("Missing membership");
    return plan;
  };
  return { site, asha, bank, join };
}
