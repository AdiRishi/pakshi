import * as Effect from "effect/Effect";
import { expect, it, vi } from "vitest";

import {
  ProviderUnclear,
  ProviderRefused,
  type Refund,
  type ProviderSchedules,
  type Schedule,
  type ScheduledPayment,
} from "../../src/provider/index.ts";
import { browserOf, createRecord, notify } from "../people.ts";
import { day, money, openSite } from "../site.ts";
import { at, charged, club, eventsOf } from "../subscriptions.ts";

const april = at("2027-04-10T08:00");
const may = at("2027-05-10T08:00");
const paid = {
  state: "paid",
  starts: new Date(april),
  until: new Date(may),
  amount: { minorUnits: 1200, currency: "GBP" },
  at: new Date(april),
  reference: "payment-april",
} as const;

async function school(onStart?: (id: string) => Promise<void>) {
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
    read: ({ id, due }) => {
      if (bank.unreadableInvoice)
        return new ProviderUnclear({ message: "Unexpected invoice lines", keyRefused: false });
      return Effect.succeed(
        bank.series.has(id)
          ? {
              state: bank.stopped.has(`series-${id}`) ? "stopped" : "active",
              reference: `series-${id}`,
              payment: bank.payments.get(due.getTime()) ?? null,
            }
          : null,
      );
    },
    stop: (reference) =>
      Effect.gen(function* () {
        if (bank.cannotStop) return yield* lost;
        bank.stopped.add(reference);
        if (bank.loseStop) return yield* lost;
        if (bank.payments.get(april)?.state === "retrying") {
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

it("leaves retries to the provider and credits a late, repeated invoice once", async () => {
  const { site, asha, bank, join } = await school();
  const plan = await join();
  expect(plan.renewal).toBe("provider");
  expect(bank.series.get(plan.id)).toMatchObject({
    firstDue: new Date(april),
    every: "month",
    amount: { minorUnits: 1200, currency: "GBP" },
  });
  bank.payments.set(april, { state: "retrying" });
  await site.advanceTo(april + day);
  expect(await asha.plans()).toMatchObject([
    {
      renewal: "provider",
      lastPaymentFailed: true,
      paidUntil: { $date: "2027-04-10T08:00:00.000Z" },
    },
  ]);
  expect(await site.has("asha", "videos")).toBe(true);
  bank.payments.set(april, paid);
  await notify(site, { id: plan.id });
  await site.settleDown();
  await notify(site, { id: plan.id });
  await site.settleDown();
  expect(await asha.plans()).toMatchObject([
    {
      renewal: "provider",
      lastPaymentFailed: false,
      paidUntil: { $date: "2027-05-10T08:00:00.000Z" },
    },
  ]);
  expect(eventsOf(site).filter((event) => event === "subscription.renewed")).toHaveLength(1);
  expect(await site.bank.charges()).toEqual([]);
  expect(await site.staff("money.membership", { id: plan.id })).toMatchObject({
    payments: [
      { amount: money(1200), standing: "paid" },
      { amount: money(1200), standing: "paid" },
    ],
  });
});

it("recovers lost enrollment and cancellation replies without restoring a cancelled schedule", async () => {
  const { site, asha, bank, join } = await school();
  bank.loseStart = true;
  const plan = await join();
  await site.advance(day);
  expect(bank.series.has(plan.id)).toBe(true);
  expect(await site.staff("money.alerts", {})).toEqual([]);
  const restore = await site.backUp();
  bank.loseStop = true;
  const cancelled = await site.call("payments.cancel", { id: plan.id }, { visitor: asha.visitor });
  expect(cancelled.renewal).toBe("stopping");
  site.emails.length = 0;
  await site.advance(day);
  expect(site.emails).toHaveLength(1);
  expect(site.emails[0]?.text).toContain("10 April 2027");
  expect(site.emails[0]?.text).not.toContain(plan.manageUrl);
  expect(bank.stopped.has(`series-${plan.id}`)).toBe(true);
  expect(await asha.plans()).toMatchObject([{ renewal: "off" }]);
  await restore();
  await site.advance(2 * day);
  expect(await asha.plans()).toMatchObject([{ renewal: "off" }]);
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advanceTo(april + 1);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await charged(site)).toEqual([1200]);
});

it("keeps provider renewal on the original account even if Pakshi can charge the new one", async () => {
  const { site, asha, bank, join } = await school();
  await join();
  bank.eligible = false;
  site.useAccount("second");
  await site.advanceTo(april + day);
  expect(await site.bank.charges()).toEqual([]);
  expect(await site.staff("money.alerts", {})).toHaveLength(1);
  site.useAccount("first");
  bank.payments.set(april, paid);
  await site.advance(day);
  expect(await asha.plans()).toMatchObject([
    { renewal: "provider", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
  expect(await site.staff("money.alerts", {})).toEqual([]);
});

it("ends access after seven days without a paid provider invoice", async () => {
  const { site, bank, join } = await school();
  const plan = await join();
  site.emails.length = 0;
  bank.payments.set(april, { state: "retrying" });
  await site.advanceTo(april + 7 * day - 1);
  expect(await site.has("asha", "videos")).toBe(true);
  expect(site.emails).toHaveLength(1);
  const retry = site.emails[0]?.text ?? "";
  expect(retry).toContain("£12.00");
  expect(retry).toMatch(/provider.*try.*again/iu);
  expect(retry).toContain("17 April 2027");
  expect(retry).toContain(plan.manageUrl);
  expect(retry).not.toContain("/pakshi/pay/");
  await site.advanceTo(april + 7 * day);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(bank.stopped.has(`series-${plan.id}`)).toBe(true);
  expect(await site.bank.charges()).toEqual([]);
  expect(eventsOf(site).filter((name) => name.startsWith("subscription."))).toEqual([
    "subscription.payment_failed",
    "subscription.ended",
  ]);
  expect(site.emails.at(-1)?.subject).toContain("has ended");
  const history = await site.staff("money.membership", { id: plan.id });
  expect(history.story.at(-1)?.words).toContain("payment never came");
});

it("honors the grace deadline when the provider stops retrying early", async () => {
  const { site, bank, join } = await school();
  const plan = await join();
  site.emails.length = 0;
  bank.payments.set(april, { state: "retrying" });
  await site.advanceTo(april + 3 * day);
  expect(site.emails[0]?.text).toContain("17 April 2027");
  bank.stopped.add(`series-${plan.id}`);
  await site.advanceTo(april + 4 * day);
  expect(await site.has("asha", "videos")).toBe(true);
  bank.payments.delete(april);
  await site.advanceTo(april + 7 * day - 1);
  expect(await site.has("asha", "videos")).toBe(true);
  expect(site.emails).toHaveLength(1);
  await site.advanceTo(april + 7 * day);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(eventsOf(site).filter((name) => name.startsWith("subscription."))).toEqual([
    "subscription.payment_failed",
    "subscription.ended",
  ]);
  expect(site.emails.at(-1)?.subject).toContain("has ended");
  const history = await site.staff("money.membership", { id: plan.id });
  expect(history.story.at(-1)?.words).toContain("payment never came");
});

it("credits an invoice paid during grace after the provider stopped the series", async () => {
  const { site, asha, bank, join } = await school();
  const plan = await join();
  bank.payments.set(april, { state: "retrying" });
  await site.advanceTo(april + day);
  bank.stopped.add(`series-${plan.id}`);
  await site.advanceTo(april + 4 * day);
  expect(eventsOf(site)).not.toContain("subscription.cancelled");
  bank.payments.set(april, { ...paid, at: new Date(site.now()) });
  await notify(site, { id: plan.id });
  await site.settleDown();
  await site.advanceTo(april + 8 * day);
  expect(await asha.plans()).toMatchObject([
    { renewal: "off", lastPaymentFailed: false, paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
  expect(await site.has("asha", "videos")).toBe(true);
  expect(eventsOf(site).filter((event) => event === "subscription.renewed")).toHaveLength(1);
  expect(eventsOf(site)).not.toContain("subscription.ended");
  expect(await site.bank.charges()).toEqual([]);
});

it("enrolls only the revised £120 annual agreement, with no local debit after a month", async () => {
  const { site, asha, bank } = await school();
  const id = await createRecord(site, "stays", { name: "Asha" });
  const monthly = { ...club, for: { stays: id }, email: "asha@home.example" };
  await asha.start(monthly);
  await asha.buy({ ...monthly, every: "year", amount: 12_000 });
  await site.advance(34 * day);
  expect(await charged(site)).toEqual([12_000]);
  expect([...bank.series.values()]).toMatchObject([
    {
      firstDue: new Date("2028-03-10T09:00:00Z"),
      every: "year",
      amount: { minorUnits: 12_000, currency: "GBP" },
    },
  ]);
});

it("waits for the old provider schedule to stop before enrolling a replacement", async () => {
  const { site, asha, bank, join } = await school();
  const monthly = await join();
  bank.cannotStop = true;
  await site.advance(day);
  await asha.buy({ ...club, every: "year", amount: 12_000 });
  await site.advance(day);
  expect([...bank.series.keys()]).toEqual([monthly.id]);
  expect(await site.has("asha", "videos")).toBe(true);
  expect(await asha.plans()).toMatchObject([{ every: "year", renewal: "enrolling" }]);
  bank.cannotStop = false;
  await site.advance(day);
  expect(bank.stopped.has(`series-${monthly.id}`)).toBe(true);
  expect(await asha.plans()).toMatchObject([{ every: "year", renewal: "provider" }]);
  expect(await site.staff("money.alerts", {})).toEqual([]);
});

it("holds mismatched invoices until the provider confirms the exact period and currency", async () => {
  const { site, asha, bank, join } = await school();
  await join();
  bank.payments.set(april, { ...paid, amount: { minorUnits: 1200, currency: "USD" } });
  await site.advanceTo(april);
  expect(await site.staff("money.alerts", {})).toHaveLength(1);
  bank.payments.set(april, { ...paid, until: new Date("2028-04-10T08:00:00Z") });
  await site.advance(day);
  expect(await asha.plans()).toMatchObject([{ paidUntil: { $date: "2027-04-10T08:00:00.000Z" } }]);
  bank.payments.set(april, paid);
  await site.advance(day);
  expect(await site.staff("money.alerts", {})).toEqual([]);
  expect(await asha.plans()).toMatchObject([{ paidUntil: { $date: "2027-05-10T08:00:00.000Z" } }]);
});

it("recovers two paid periods from the provider after losing local observations", async () => {
  const { site, asha, bank, join } = await school();
  await join();
  const restore = await site.backUp();
  bank.payments.set(april, paid);
  await site.advanceTo(april);
  bank.payments.set(may, {
    ...paid,
    starts: new Date(may),
    until: new Date("2027-06-10T08:00:00Z"),
    at: new Date(may),
    reference: "payment-may",
  });
  await site.advanceTo(may);
  await restore();
  await site.advance(day);
  expect(await asha.plans()).toMatchObject([
    { renewal: "provider", paidUntil: { $date: "2027-06-10T08:00:00.000Z" } },
  ]);
  expect(await site.bank.charges()).toEqual([]);
});

it("returns a provider debit that settles after cancellation without reopening access", async () => {
  const { site, bank, asha, join } = await school();
  const plan = await join();
  bank.payments.set(april, { state: "processing" });
  await site.advanceTo(april - 60_000);
  await site.call("payments.cancel", { id: plan.id }, { visitor: asha.visitor });
  await site.settleDown();
  expect(bank.stopped.has(`series-${plan.id}`)).toBe(true);
  bank.payments.set(april, paid);
  await site.advanceTo(april);
  await notify(site, { id: plan.id });
  await site.settleDown();
  expect([...bank.refunds.values()]).toMatchObject([
    { payment: "payment-april", amount: { minorUnits: 1200, currency: "GBP" } },
  ]);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(eventsOf(site)).not.toContain("subscription.renewed");
});

it("does not switch to local debits after a provider refuses registration", async () => {
  const { site, bank, join } = await school();
  bank.refuseStart = true;
  const plan = await join();
  expect(plan.renewal).toBe("off");
  expect(await site.staff("money.alerts", {})).toHaveLength(1);
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advanceTo(april + day);
  expect(await charged(site)).toEqual([1200]);
  expect(await site.has("asha", "videos")).toBe(false);
});

it("rejects local pause and card replacement for a provider-managed subscription", async () => {
  const { site, asha, join } = await school();
  const plan = await join();
  await expect(
    site.staff("money.pause", { membership: plan.id, until: "2027-03-27" }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(asha.checkoutIn(await asha.send(plan.manageUrl, [["do", "card"]]))).toBeNull();
  expect(await asha.plans()).toMatchObject([{ renewal: "provider", pausedUntil: null }]);
});

it.each(["refund", "dispute"] as const)(
  "keeps the same provider series when staff leave a partial %s in place",
  async (why) => {
    const { site, asha, bank, join } = await school();
    await join();
    const [payment] = await site.bank.payments();
    if (!payment) throw new Error("Missing first payment");
    await site.bank.takeBack(payment.reference, why, 200);
    await site.advance(day);
    const [alert] = await site.staff("money.alerts", {});
    if (!alert) throw new Error("Missing adjustment");
    await site.staff("money.solved", { about: alert.about });
    bank.payments.set(april, paid);
    await site.advanceTo(april + 1);
    expect(bank.stopped.size).toBe(0);
    expect(await asha.plans()).toMatchObject([
      { renewal: "provider", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
    ]);
    expect(eventsOf(site)).not.toContain("subscription.cancelled");
  },
);

it("stops a provider series approved after cancellation even if the enrollment reply is lost", async () => {
  let enrolling: string | undefined;
  const accepted = Promise.withResolvers<void>();
  const { site, asha, bank } = await school((id) => {
    enrolling = id;
    return accepted.promise;
  });
  bank.loseStart = true;
  const joining = asha.buy(club);
  const id = await vi.waitUntil(() => enrolling);
  try {
    await site.call("payments.cancel", { id }, { visitor: asha.visitor });
    await site.job("payments.schedule", { id });
  } finally {
    accepted.resolve();
  }
  await joining;
  await site.advance(day);
  expect(bank.stopped.has(`series-${id}`)).toBe(true);
  expect(await asha.plans()).toMatchObject([{ renewal: "off" }]);
  expect(await site.has("asha", "videos")).toBe(true);
  expect(eventsOf(site).filter((event) => event === "subscription.cancelled")).toHaveLength(1);
});

it.each([
  {
    term: "annual",
    offer: { ...club, every: "year", amount: 12_000 },
    notice: at("2028-02-09T09:00"),
    amount: "£120.00",
  },
  {
    term: "introductory",
    offer: { ...club, first: money(0) },
    notice: at("2027-04-03T08:00"),
    amount: "£12.00",
  },
] as const)(
  "warns once before the next provider debit on an $term plan",
  async ({ offer, notice, amount }) => {
    const { site, asha } = await school();
    await asha.buy(offer);
    const [plan] = await asha.plans();
    if (!plan) throw new Error("No subscription");
    site.emails.length = 0;
    site.sleepUntil(notice - 1);
    await site.hourly();
    expect(site.emails).toEqual([]);
    await site.advanceTo(notice);
    await site.job("payments.renew", { id: plan.id });
    await site.settleDown();
    expect(site.emails).toMatchObject([
      { subject: expect.stringContaining(amount), text: expect.stringContaining(plan.manageUrl) },
    ]);
    expect(await site.bank.charges()).toEqual([]);
  },
);

it.each([
  { outcome: "closes the unpaid invoice", payOnClose: false, refunds: [] },
  {
    outcome: "returns the payment that raced invoice closure",
    payOnClose: true,
    refunds: [{ payment: "payment-april", amount: { minorUnits: 1200, currency: "GBP" } }],
  },
])("$outcome after losing the provider stop reply", async ({ payOnClose, refunds }) => {
  const { site, bank, asha, join } = await school();
  const plan = await join();
  bank.payments.set(april, { state: "retrying" });
  await site.advanceTo(april);
  bank.loseStop = true;
  await site.call("payments.cancel", { id: plan.id }, { visitor: asha.visitor });
  await site.settleDown();
  expect(bank.stopped.has(`series-${plan.id}`)).toBe(true);
  expect(bank.payments.get(april)).toEqual({ state: "retrying" });
  bank.loseStop = false;
  bank.payOnClose = payOnClose;
  await site.advance(day);
  expect(bank.payments.get(april)).toEqual(payOnClose ? paid : undefined);
  expect([...bank.refunds.values()]).toMatchObject(refunds);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(eventsOf(site)).not.toContain("subscription.renewed");
});

it("stops future debits while a renewal invoice still needs reconciliation", async () => {
  const { site, asha, bank, join } = await school();
  const plan = await join();
  await site.advanceTo(april - 1);
  bank.payments.set(april, paid);
  bank.unreadableInvoice = true;
  await site.advanceTo(april);
  await site.call("payments.cancel", { id: plan.id }, { visitor: asha.visitor });
  await site.settleDown();
  expect(bank.stopped.has(`series-${plan.id}`)).toBe(true);
  const pending = await site.staff("money.membership", { id: plan.id });
  expect(pending.renewal).toBe("stopping");
  expect(pending.alerts).toHaveLength(1);
  expect(bank.refunds.size).toBe(0);

  bank.unreadableInvoice = false;
  await site.advance(day);
  expect(await site.staff("money.membership", { id: plan.id })).toMatchObject({
    renewal: "off",
    alerts: [],
  });
  expect([...bank.refunds.values()]).toMatchObject([
    { payment: "payment-april", amount: { minorUnits: 1200, currency: "GBP" } },
  ]);
  expect(eventsOf(site)).not.toContain("subscription.renewed");
  expect(await site.has("asha", "videos")).toBe(false);
});
