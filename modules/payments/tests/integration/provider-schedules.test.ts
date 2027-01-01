import { expect, it } from "vitest";

import { createRecord, notify } from "../people.ts";
import { april, may, openScheduledSchool, paid } from "../schedules.ts";
import { day, money } from "../site.ts";
import { at, charged, club, eventsOf } from "../subscriptions.ts";

it("leaves retries to the provider and credits a late, repeated invoice once", async () => {
  const { site, asha, bank, join } = await openScheduledSchool();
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
  const { text } = await asha.get(plan.manageUrl);
  expect(text).toContain("Without a payment, it ends on 17 April 2027.");
  expect(text).toContain("We'll try Pretend 4242 again");
  expect(text).not.toContain("will be charged on");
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
  const membership = await site.staff("money.membership", { id: plan.id });
  expect(membership).toMatchObject({
    payments: [
      { amount: money(1200), standing: "paid" },
      { amount: money(1200), standing: "paid" },
    ],
  });
  const id = membership.payments[0]?.id ?? "";
  expect(await site.staff("money.payment", { id })).toMatchObject({
    attempts: [
      {
        kind: "scheduled",
        receipts: [{ reference: "payment-april", amount: money(1200), paidAt: april }],
      },
    ],
  });
});

it("recovers lost enrollment and cancellation replies without restoring a cancelled schedule", async () => {
  const { site, asha, bank, join } = await openScheduledSchool();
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
  const { text } = await asha.get(plan.manageUrl);
  expect(text).toContain("it ends on 10 April 2027");
  expect(text).not.toContain("Stop the subscription");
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
  const { site, asha, bank, join } = await openScheduledSchool();
  await join();
  await site.advanceTo(april - day);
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
  const { site, bank, join } = await openScheduledSchool();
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
  const { site, bank, join } = await openScheduledSchool();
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
  const { site, asha, bank, join } = await openScheduledSchool();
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

/** The school takes its key away before the due day, and Stripe goes on without Pakshi. */
async function unreadable() {
  const school = await openScheduledSchool();
  const { site, asha, join } = school;
  const { id, manageUrl } = await join();
  await site.advanceTo(april - 2 * day);
  site.retireProvider("pretend");
  return {
    ...school,
    id,
    plan: () => site.staff("money.membership", { id }),
    page: async () => (await asha.get(manageUrl)).text,
    stop: () => asha.send(manageUrl, [["do", "stop"]]),
    mayWatch: () => site.has("asha", "videos"),
    shown: async () => (await site.staff("money.membership", { id })).access,
  };
}

it("keeps access while nobody can read whether the provider took the month, and counts it once", async () => {
  const { site, asha, bank, mayWatch, shown } = await unreadable();
  bank.payments.set(april, paid);
  await site.advanceTo(april + 8 * day);
  expect(await mayWatch()).toBe(true);
  const latest = { state: "open", until: april + 30 * day, unlessPaid: true };
  expect(await shown()).toEqual(latest);
  await site.advance(5 * day);
  expect(await shown()).toEqual(latest);

  site.reconnectProvider("pretend");
  await site.advance(day);
  expect(await mayWatch()).toBe(true);
  expect(await asha.plans()).toMatchObject([
    { renewal: "provider", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
  expect(eventsOf(site)).not.toContain("access.ended");
  expect(eventsOf(site).filter((name) => name === "subscription.renewed")).toHaveLength(1);
  expect(await charged(site)).toEqual([1200]);
});

const mayBePaid = "The next payment may have gone through already.";

it("says on both pages that the month may be paid, and never names a charge in the past", async () => {
  const { site, bank, plan, page } = await unreadable();
  await site.advanceTo(april - 60_000);
  expect((await plan()).alerts).toHaveLength(1);
  expect((await plan()).next).toEqual({ what: "collect", at: april, by: "provider" });
  expect(await page()).toContain("will be charged on 10 April 2027");
  expect(await page()).not.toContain(mayBePaid);

  bank.payments.set(april, paid);
  await site.advanceTo(april + 2 * day);
  expect((await plan()).next).toEqual({ what: "find_out", at: null, by: "pakshi" });
  expect(await page()).toContain(mayBePaid);
  expect(await page()).not.toMatch(/will be charged on|Pay £/u);

  site.reconnectProvider("pretend");
  await site.advance(day);
  expect((await plan()).next).toEqual({ what: "collect", at: may, by: "provider" });
  expect(await page()).toContain("will be charged on 10 May 2027");
  expect(await page()).not.toContain(mayBePaid);
});

it("shows when access closed while the provider still processes the renewal", async () => {
  const { site, bank, join } = await openScheduledSchool();
  const { id } = await join();
  bank.payments.set(april, { state: "processing" });
  await site.advanceTo(april + 8 * day);

  expect(await site.has("asha", "videos")).toBe(false);
  const access = { state: "closed", until: april + 7 * day, unlessPaid: false };
  expect((await site.staff("money.membership", { id })).access).toEqual(access);
  bank.unreadableInvoice = true;
  await site.staff("money.stop", { membership: id, now: true });
  await site.settleDown();
  expect((await site.staff("money.membership", { id })).access).toEqual(access);
  bank.unreadableInvoice = false;
  bank.payments.delete(april);
  await site.advance(day);
  expect(await site.staff("money.membership", { id })).toMatchObject({ renewal: "off", access });
});

it("says that a charge is pending while the provider works on it, until it says how it went", async () => {
  const { site, asha, bank, join } = await openScheduledSchool();
  const { id, manageUrl } = await join();
  const look = async () => {
    const { next, access, alerts } = await site.staff("money.membership", { id });
    return { next, access, alerts, text: (await asha.get(manageUrl)).text };
  };
  bank.payments.set(april, { state: "processing" });
  await site.advanceTo(april - 60_000);
  expect((await look()).next).toEqual({ what: "collect", at: april, by: "provider" });

  await site.advanceTo(april + 2 * day);
  const access = { state: "open", until: april + 7 * day, unlessPaid: true };
  const pending = await look();
  expect(pending).toMatchObject({
    next: { what: "find_out", at: null, by: "pakshi" },
    access,
    alerts: [],
    text: expect.stringContaining(mayBePaid),
  });
  expect(pending.text).not.toMatch(/will be charged on|Pay £/u);

  bank.payments.set(april, { state: "retrying" });
  await site.advance(day);
  const failed = await look();
  expect(failed).toMatchObject({
    next: { what: "collect_again", at: april + 7 * day, by: "provider" },
    access,
    text: expect.stringContaining("We'll try Pretend 4242 again"),
  });
  expect(failed.text).not.toContain(mayBePaid);

  bank.payments.set(april, paid);
  await site.advance(day);
  const recovered = await look();
  expect(recovered).toMatchObject({
    next: { what: "collect", at: may, by: "provider" },
    text: expect.stringContaining("will be charged on 10 May 2027"),
  });
  expect(recovered.text).not.toContain(mayBePaid);
});

it("names a charge that is known to have failed, also when nobody can read the provider again", async () => {
  const { site, bank, plan, page } = await unreadable();
  bank.payments.set(april, { state: "retrying" });
  site.reconnectProvider("pretend");
  await site.advanceTo(april + day);
  site.retireProvider("pretend");
  await site.advance(day);
  expect((await plan()).alerts).toHaveLength(1);
  expect((await plan()).next).toEqual({
    what: "collect_again",
    at: april + 7 * day,
    by: "provider",
  });
  expect(await page()).toContain("Without a payment, it ends on 17 April 2027.");
  expect(await page()).not.toContain(mayBePaid);
});

it("says that a stop waits for the provider while nobody can read it", async () => {
  const { site, plan, stop } = await unreadable();
  await site.advanceTo(april + 2 * day);
  await stop();
  await site.settleDown();
  expect((await plan()).next).toMatchObject({ what: "cancel", by: "provider" });
});

it("keeps the alert of a provider that nobody can read until it answers, and tells staff why", async () => {
  const { site, bank, mayWatch, plan, shown } = await unreadable();
  bank.payments.set(april, paid);
  await site.advanceTo(april + 2 * day);
  const { alerts } = await plan();
  expect(alerts).toMatchObject([{ canSolve: false }]);
  const about = alerts[0]?.about ?? "";
  await expect(site.staff("money.solved", { about })).rejects.toMatchObject({
    code: "condition",
    message: expect.stringContaining("stays here until it is clear"),
  });
  expect((await plan()).alerts).toEqual(alerts);
  expect(await shown()).toEqual({ state: "open", until: april + 30 * day, unlessPaid: true });
  await site.advanceTo(april + 8 * day);
  expect(await mayWatch()).toBe(true);

  site.reconnectProvider("pretend");
  await site.advance(day);
  expect((await plan()).alerts).toEqual([]);
});

it("closes access after 30 days offline and recovers the missed receipt on reconnection", async () => {
  const { site, bank, mayWatch, shown } = await unreadable();
  bank.payments.set(april, paid);
  await site.advanceTo(april + day);
  site.sleepUntil(april + 30 * day - 1);
  await site.hourly();
  expect(await mayWatch()).toBe(true);
  await site.advance(1);
  expect(await mayWatch()).toBe(false);
  site.sleepUntil(april + 35 * day);
  await site.hourly();
  expect(await mayWatch()).toBe(false);
  expect(await shown()).toEqual({ state: "closed", until: april + 30 * day, unlessPaid: false });
  site.reconnectProvider("pretend");
  await site.advance(day);
  await site.advance(day);
  expect(
    await site.staff("money.payments", { search: "", show: "all", cursor: null }),
  ).toMatchObject({ items: [{ standing: "paid" }, { standing: "paid" }] });
});

it("keeps the 30-day access end when staff stop billing during a provider outage", async () => {
  const { site, id, plan, mayWatch } = await unreadable();
  await site.advanceTo(april + day);
  site.sleepUntil(may - 1);
  await site.hourly();
  expect(await mayWatch()).toBe(true);
  await site.advanceTo(may);
  expect(await mayWatch()).toBe(false);
  const access = { state: "closed", until: may };
  expect((await plan()).access).toMatchObject(access);
  await site.advance(2 * day);
  await site.staff("money.stop", { membership: id, now: true });
  await site.settleDown();
  expect(await plan()).toMatchObject({ renewal: "stopping", at: may + 2 * day, access });
  site.reconnectProvider("pretend");
  await site.advance(day);
  expect(await plan()).toMatchObject({ renewal: "off", at: may + 2 * day, access });
});

it("goes back to seven days when the provider says that its charge failed", async () => {
  const { site, bank, id, mayWatch, shown, plan } = await unreadable();
  await site.advanceTo(april + 3 * day);
  expect(await shown()).toMatchObject({ until: april + 30 * day });
  bank.payments.set(april, { state: "retrying" });
  site.reconnectProvider("pretend");
  await site.advance(2 * 60 * 60_000);
  expect(await shown()).toEqual({ state: "open", until: april + 7 * day, unlessPaid: true });
  // The failure is known now, so another silence makes nothing longer.
  site.retireProvider("pretend");
  await site.advanceTo(april + 7 * day - 1);
  expect(await mayWatch()).toBe(true);
  await site.advanceTo(april + 7 * day);
  expect(await mayWatch()).toBe(false);
  await site.advance(2 * day);
  expect(await mayWatch()).toBe(false);
  await site.staff("money.stop", { membership: id, now: true });
  await site.settleDown();
  const access = { state: "closed", until: april + 7 * day };
  expect(await plan()).toMatchObject({ renewal: "stopping", at: april + 9 * day, access });
  site.reconnectProvider("pretend");
  await site.advance(day);
  expect(await plan()).toMatchObject({ renewal: "off", at: april + 9 * day, access });
});

it.each([
  { stops: "and stops", cannotStop: false },
  { stops: "and doesn't confirm that it stops", cannotStop: true },
])("closes if the provider says after the week that the month isn't paid $stops", async (one) => {
  const { site, bank, mayWatch, shown } = await unreadable();
  await site.advanceTo(april + 9 * day);
  expect(await mayWatch()).toBe(true);
  bank.payments.set(april, { state: "retrying" });
  bank.cannotStop = one.cannotStop;
  site.reconnectProvider("pretend");
  const answeredAt = april + 9 * day + 3 * 60 * 60_000;
  site.sleepUntil(answeredAt);
  await site.hourly();
  expect(await mayWatch()).toBe(false);
  expect(await shown()).toMatchObject(
    one.cannotStop ? { state: "closed" } : { state: "closed", until: answeredAt },
  );
  await site.advance(day);
  expect(await mayWatch()).toBe(false);
});

it("keeps access while the bank still works on a charge that nobody could read before", async () => {
  const { site, bank, mayWatch, shown } = await unreadable();
  await site.advanceTo(april + 9 * day);
  bank.payments.set(april, { state: "processing" });
  site.reconnectProvider("pretend");
  await site.advance(3 * 60 * 60_000);
  expect(await mayWatch()).toBe(true);
  expect(await shown()).toEqual({ state: "open", until: april + 30 * day, unlessPaid: true });
  bank.payments.set(april, paid);
  await site.advance(2 * 60 * 60_000);
  expect(await mayWatch()).toBe(true);
  expect(await site.staff("money.alerts", {})).toEqual([]);
  expect(eventsOf(site)).not.toContain("access.ended");
});

it("enrolls only the revised £120 annual agreement, with no local debit after a month", async () => {
  const { site, asha, bank } = await openScheduledSchool();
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
  const { site, asha, bank, join } = await openScheduledSchool();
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

async function disputedRenewal() {
  const school = await openScheduledSchool();
  const { bank, site, join } = school;
  const { id } = await join();
  bank.payments.set(april, {
    ...paid,
    amount: { minorUnits: 1800, currency: "GBP" },
    invoice: { reference: "in_april", url: "https://bank.example/invoices/in_april" },
  });
  site.sleepUntil(april);
  await site.hourly();
  return { ...school, id, membership: () => site.staff("money.membership", { id }) };
}

it("keeps the agreed price and access deadline when a provider collects more", async () => {
  const { site, id, bank, membership } = await disputedRenewal();
  await notify(site, { id });
  await site.settleDown();
  const plan = await membership();
  expect(plan).toMatchObject({
    amount: money(1200),
    paidUntil: april,
    payments: [{ amount: money(1200), standing: "paid" }],
    renewal: "provider",
    access: { state: "open", until: may, unlessPaid: true },
    alerts: [
      {
        canSolve: true,
        subscription: id,
        payment: null,
        invoice: { reference: "in_april", url: "https://bank.example/invoices/in_april" },
      },
    ],
    mismatches: [
      {
        schedule: `series-${id}`,
        reference: "payment-april",
        paidAt: april,
        expected: { amount: money(1200), from: april, until: may },
        collected: { amount: money(1800), from: april, until: may },
      },
    ],
  });
  const words = plan.alerts[0]?.words;
  expect(words).toContain("£12.00");
  expect(words).toContain("£18.00");
  expect(words).toContain("access deadline is May 10, 2027");
  expect(words).toContain("still billing");
  site.sleepUntil(may - 1);
  await site.hourly();
  expect(await site.has("asha", "videos")).toBe(true);
  bank.payments.set(may, {
    ...paid,
    reference: "payment-may",
    amount: { minorUnits: 1800, currency: "GBP" },
    starts: new Date(may),
    until: new Date("2027-06-10T08:00:00Z"),
    at: new Date(may),
  });
  site.sleepUntil(may + 2 * day);
  await site.hourly();
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await membership()).toMatchObject({
    renewal: "provider",
    access: { state: "closed", until: may },
    payments: [{ amount: money(1200) }],
    alerts: [{ canSolve: true }],
    mismatches: [{ reference: "payment-april", solvedAt: null }],
  });
  expect(bank.stopped.size).toBe(0);
  expect(bank.refunds.size).toBe(0);
  expect(eventsOf(site)).not.toContain("subscription.renewed");
});

it("keeps a handled receipt off the list without changing access or hiding a new payment", async () => {
  const { site, bank, id, membership } = await disputedRenewal();
  const [alert] = await site.staff("money.alerts", {});
  if (!alert) throw new Error("Missing discrepancy");
  await site.staff("money.solved", { about: alert.about });
  await notify(site, { id });
  await site.settleDown();
  site.sleepUntil(april + 8 * day);
  await site.hourly();
  expect(await membership()).toMatchObject({
    alerts: [],
    access: { state: "open", until: may },
    mismatches: [
      { reference: "payment-april", collected: { amount: money(1800) }, solvedAt: april },
    ],
  });
  expect(await site.has("asha", "videos")).toBe(true);
  bank.payments.set(april, {
    ...paid,
    reference: "another",
    until: new Date("2028-04-10T08:00:00Z"),
  });
  await notify(site, { id });
  await site.settleDown();
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { words: expect.stringContaining("April 10, 2028"), canSolve: true },
  ]);
});

it.each([
  { stop: "buyer", at: april + 2 * day, until: april + 2 * day, date: "April 12" },
  { stop: "immediate", at: april + 2 * day, until: april + 2 * day, date: "April 12" },
  { stop: "buyer", at: may + 2 * day, until: may, date: "May 10" },
  { stop: "immediate", at: may + 2 * day, until: may, date: "May 10" },
  { stop: "period end", at: may + 2 * day, until: may, date: "May 10" },
])(
  "keeps the $date access deadline through cancellation of a disputed renewal ($stop)",
  async ({ stop, at, until, date }) => {
    const { site, asha, id, bank, membership } = await disputedRenewal();
    site.sleepUntil(at);
    await site.hourly();
    expect(await site.has("asha", "videos")).toBe(at < may);
    bank.unreadableInvoice = true;
    if (stop === "buyer") await site.call("payments.cancel", { id }, { visitor: asha.visitor });
    else await site.staff("money.stop", { membership: id, now: stop === "immediate" });
    await site.settleDown();
    const plan = await membership();
    const access = { state: "closed", until };
    expect(plan).toMatchObject({ renewal: "stopping", at, paidUntil: april, access });
    const dispute = plan.alerts.find((alert) => alert.invoice?.reference === "in_april");
    expect(dispute?.words).toContain(`access deadline is ${date}, 2027`);
    expect(dispute?.words).not.toContain("stopped billing");
    bank.unreadableInvoice = false;
    await site.advance(day);
    expect(await membership()).toMatchObject({
      renewal: "off",
      at,
      paidUntil: april,
      access,
      alerts: [{ words: expect.stringContaining(`access deadline is ${date}, 2027`) }],
    });
    expect(await site.has("asha", "videos")).toBe(false);
  },
);

it("keeps the earlier access end on the membership list after staff close the alert", async () => {
  const { site, id } = await disputedRenewal();
  site.sleepUntil(may + 2 * day);
  await site.hourly();
  await site.staff("money.stop", { membership: id, now: true });
  await site.settleDown();
  const [alert] = await site.staff("money.alerts", {});
  if (!alert) throw new Error("Missing discrepancy");
  expect(alert.words).toContain("access deadline is May 10, 2027");
  await site.staff("money.solved", { about: alert.about });
  const { items } = await site.staff("money.memberships", {
    search: "",
    show: "over",
    cursor: null,
  });
  expect(items).toMatchObject([{ id, at: may + 2 * day, access: { state: "closed", until: may } }]);
});

it("lets a corrected renewal carry access past the disputed deadline", async () => {
  const { site, bank, id, membership } = await disputedRenewal();
  bank.payments.set(april, paid);
  await site.advance(day);
  site.sleepUntil(may + 2 * day);
  await site.hourly();
  expect(await site.has("asha", "videos")).toBe(true);
  await site.staff("money.stop", { membership: id, now: true });
  await site.settleDown();
  expect(await membership()).toMatchObject({
    paidUntil: may,
    access: { state: "closed", until: may + 2 * day },
    alerts: [],
  });
});

it.each(["buyer", "staff"] as const)(
  "keeps a confirmed cancellation by %s even while the disputed invoice stays paid",
  async (who) => {
    const { site, asha, id, bank, membership } = await disputedRenewal();
    if (who === "buyer") await site.call("payments.cancel", { id }, { visitor: asha.visitor });
    else await site.staff("money.stop", { membership: id, now: false });
    await site.settleDown();
    expect(bank.stopped.has(`series-${id}`)).toBe(true);
    const stopped = await membership();
    expect(stopped).toMatchObject({
      renewal: "off",
      access: { state: "closed" },
      alerts: [{ canSolve: true, words: expect.stringContaining("stopped billing") }],
    });
    const [alert] = stopped.alerts;
    if (!alert) throw new Error("Missing discrepancy");
    await site.staff("money.solved", { about: alert.about });
    await notify(site, { id });
    site.sleepUntil(may + 2 * day);
    await site.hourly();
    expect(await membership()).toMatchObject({
      renewal: "off",
      alerts: [],
      payments: [{ amount: money(1200) }],
      mismatches: [
        { reference: "payment-april", collected: { amount: money(1800) }, solvedAt: april },
      ],
    });
    expect(await site.has("asha", "videos")).toBe(false);
    expect(bank.refunds.size).toBe(0);
    expect(eventsOf(site)).not.toContain("subscription.renewed");
    expect(site.failures).toEqual([]);
  },
);

it("holds mismatched invoices until the provider confirms the exact period and currency", async () => {
  const { site, asha, bank, join } = await openScheduledSchool();
  const { id } = await join();
  bank.payments.set(april, { ...paid, amount: { minorUnits: 1200, currency: "USD" } });
  await site.advanceTo(april);
  expect(await site.staff("money.alerts", {})).toHaveLength(1);
  bank.payments.set(april, { ...paid, until: new Date("2028-04-10T08:00:00Z") });
  await site.advance(day);
  expect(await asha.plans()).toMatchObject([{ paidUntil: { $date: "2027-04-10T08:00:00.000Z" } }]);
  bank.payments.set(april, paid);
  await site.advance(day);
  await notify(site, { id });
  await site.settleDown();
  expect(await site.staff("money.alerts", {})).toEqual([]);
  expect(await asha.plans()).toMatchObject([{ paidUntil: { $date: "2027-05-10T08:00:00.000Z" } }]);
  expect(eventsOf(site).filter((event) => event === "subscription.renewed")).toHaveLength(1);
  const membership = await site.staff("money.membership", { id });
  const renewal = membership.payments.find((payment) => payment.period?.from === april);
  if (!renewal) throw new Error("Missing April renewal");
  expect(await site.staff("money.payment", { id: renewal.id })).toMatchObject({
    attempts: [
      {
        amount: money(1200),
        receipts: [{ reference: "payment-april", amount: money(1200, "USD") }],
      },
    ],
  });
});

it("recovers two paid periods from the provider after losing local observations", async () => {
  const { site, asha, bank, join } = await openScheduledSchool();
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
  const { site, bank, asha, join } = await openScheduledSchool();
  const plan = await join();
  bank.payments.set(april, { state: "processing" });
  await site.advanceTo(april);
  await site.call("payments.cancel", { id: plan.id }, { visitor: asha.visitor });
  await site.settleDown();
  expect(bank.stopped.has(`series-${plan.id}`)).toBe(true);
  expect(bank.refunds.size).toBe(0);
  bank.payments.set(april, paid);
  await site.advance(60 * 60_000);
  expect(bank.refunds.size).toBe(1);
  await notify(site, { id: plan.id });
  await site.settleDown();
  expect([...bank.refunds.values()]).toMatchObject([
    { payment: "payment-april", amount: { minorUnits: 1200, currency: "GBP" } },
  ]);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(eventsOf(site)).not.toContain("subscription.renewed");
});

it("does not switch to local debits after a provider refuses registration", async () => {
  const { site, bank, join } = await openScheduledSchool();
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
  const { site, asha, join } = await openScheduledSchool();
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
    const { site, asha, bank, join } = await openScheduledSchool();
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
  const enrolling = Promise.withResolvers<string>();
  const accepted = Promise.withResolvers<void>();
  const { site, asha, bank } = await openScheduledSchool((id) => {
    enrolling.resolve(id);
    return accepted.promise;
  });
  bank.loseStart = true;
  const joining = asha.buy(club);
  const id = await enrolling.promise;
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
    const { site, asha } = await openScheduledSchool();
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
  const { site, bank, asha, join } = await openScheduledSchool();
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
  const { site, asha, bank, join } = await openScheduledSchool();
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
