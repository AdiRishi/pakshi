import { expect, it } from "vitest";

import { browserOf, listOf } from "../people.ts";
import { day, minute, openSite } from "../site.ts";
import { at, charged, club, eventsOf, linkIn } from "../subscriptions.ts";

const april = at("2027-04-10T08:00");
const deadline = april + 7 * day;
const latest = april + 30 * day;

/** Asha pays each month by link. The bank falls silent as she comes back from its page. */
async function silentSince(from: number, { pays = false, has = 1200 } = {}) {
  const site = await openSite({
    bankIs: (bank) => ({
      renewals: { kind: "by_link" },
      open: (asked) =>
        bank.open(
          from <= site.now() ? { ...asked, amount: { ...asked.amount, minorUnits: has } } : asked,
        ),
    }),
  });
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  const [plan] = await asha.plans();
  const id = plan?.id ?? "";
  await site.advanceTo(from);
  const url = linkIn(site);
  const checkout = asha.checkoutIn(await asha.agree(url)) ?? "";
  if (pays) await site.bank.pay(checkout);
  await site.bank.feel({ answers: false });
  const back = () => asha.get(`${new URL(url).pathname}/back`);
  await back();
  const { nextPayment } = {
    nextPayment: (await site.staff("money.membership", { id })).payments[0]?.id ?? "",
  };
  return {
    site,
    asha,
    url,
    back,
    plan: { id, manageUrl: plan?.manageUrl ?? "" },
    payment: nextPayment,
    mayWatch: () => site.has("asha", "videos"),
    shown: async () => (await site.staff("money.membership", { id })).access,
  };
}

it("keeps access for 30 days from the paid day, tells staff the day, and opens again if it was paid", async () => {
  const { site, asha, mayWatch, shown } = await silentSince(april + day, { pays: true });
  expect(await shown()).toEqual({ state: "open", until: latest, unlessPaid: true });
  await site.advance(day);
  site.sleepUntil(latest - 1);
  await site.hourly();
  expect(await mayWatch()).toBe(true);
  // Still nothing, and looking again doesn't make it longer.
  await site.advanceTo(latest);
  site.sleepUntil(latest + 5 * day);
  await site.hourly();
  expect(await mayWatch()).toBe(false);
  expect(await shown()).toEqual({ state: "closed", until: latest, unlessPaid: false });
  await site.bank.feel({ answers: true });
  await site.advance(day);
  expect(await mayWatch()).toBe(true);
  expect(await asha.plans()).toMatchObject([{ paidUntil: { $date: "2027-05-10T08:00:00.000Z" } }]);
  expect(await charged(site)).toEqual([1200, 1200]);
});

it("goes back to seven days as soon as the bank says that nobody paid", async () => {
  const { site, payment, mayWatch, shown } = await silentSince(april + day);
  await site.advance(2 * day);
  await site.bank.feel({ answers: true });
  await site.staff("money.look_again", { payment });
  expect(await shown()).toEqual({ state: "open", until: deadline, unlessPaid: true });
  // The account itself has the shorter time, also if nothing here runs in between.
  site.sleepUntil(deadline - 1);
  expect(await mayWatch()).toBe(true);
  site.sleepUntil(deadline);
  expect(await mayWatch()).toBe(false);
});

it("closes at once if the bank says so after the seven days, and another silence opens nothing", async () => {
  const { site, asha, url, back, payment, mayWatch } = await silentSince(april + day);
  await site.advanceTo(deadline + 3 * day);
  expect(await mayWatch()).toBe(true);
  await site.bank.feel({ answers: true });
  await site.staff("money.look_again", { payment });
  expect(await mayWatch()).toBe(false);
  await asha.agree(url);
  await site.bank.feel({ answers: false });
  await back();
  expect(await mayWatch()).toBe(false);
  await site.advance(day);
  expect(await mayWatch()).toBe(false);
});

it("closes once staff have dealt with a wrong amount, and stays closed", async () => {
  const { site, payment, mayWatch } = await silentSince(april + day, { pays: true, has: 500 });
  await site.bank.feel({ answers: true });
  await site.staff("money.look_again", { payment });
  await site.advanceTo(deadline + day);
  expect(await mayWatch()).toBe(true);
  const [alert] = await site.staff("money.alerts", {});
  expect(alert).toMatchObject({ canSolve: true });
  await site.staff("money.solved", { about: alert?.about ?? "" });
  expect(await mayWatch()).toBe(false);
  await site.advance(2 * day);
  expect(await mayWatch()).toBe(false);
});

it.each([
  { when: "before the paid day", from: april - day, closes: april },
  { when: "in the extension", from: april + day, closes: deadline + 2 * day },
])("stays closed after a cancellation $when while the bank is still silent", async (one) => {
  const { site, asha, plan, mayWatch } = await silentSince(one.from);
  if (one.closes > april) await site.advanceTo(one.closes);
  expect(await mayWatch()).toBe(true);
  await asha.send(plan.manageUrl, [["do", "stop"]]);
  await site.advance(10 * minute);
  // The account itself has the right day, also if nothing here runs until then.
  site.sleepUntil(Math.max(site.now(), one.closes + minute));
  expect(await mayWatch()).toBe(false);
  await site.advance(3 * day);
  expect(await mayWatch()).toBe(false);
  expect(eventsOf(site).filter((name) => name === "access.started")).toHaveLength(1);
});

it("stays closed during a pause while the bank is still silent", async () => {
  const { site, plan, mayWatch } = await silentSince(april - 2 * day);
  await site.staff("money.pause", { membership: plan.id, until: "2027-06-01" });
  expect(await mayWatch()).toBe(false);
  await site.advance(10 * day);
  expect(await mayWatch()).toBe(false);
});

it("keeps the locker of a guest until the bank has answered, and says so", async () => {
  const site = await openSite({ bankIs: { renewals: { kind: "by_link" } } });
  const guest = browserOf(site, null, "guest-1");
  await guest.buy({
    title: "A locker",
    every: "month",
    creates: { lockers: [{ number: 4 }] },
    email: "asha@home.example",
  });
  const [plan] = await guest.plans();
  await site.advanceTo(april + day);
  const url = linkIn(site);
  await guest.agree(url);
  await site.bank.feel({ answers: false });
  await guest.get(`${new URL(url).pathname}/back`);
  await site.advance(day);
  site.sleepUntil(latest + 5 * day);
  await site.hourly();
  expect(await listOf(site, "lockers")).toHaveLength(1);
  const { access } = await site.staff("money.membership", { id: plan?.id ?? "" });
  expect(access).toEqual({ state: "open", until: null, unlessPaid: false });
  await site.bank.feel({ answers: true });
  await site.advance(day);
  await site.advance(day);
  expect(await listOf(site, "lockers")).toEqual([]);
});
