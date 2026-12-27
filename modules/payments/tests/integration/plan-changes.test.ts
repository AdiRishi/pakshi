import { expect, it } from "vitest";

import { browserOf, createRecord, listOf, notify, sorted } from "../people.ts";
import { day, minute, money, openSite, type TestSite } from "../site.ts";
import {
  booksAgree,
  club,
  silver,
  gold,
  warnsFirst,
  at,
  eventsOf,
  charged,
  linkIn,
  askedEarly,
} from "../subscriptions.ts";

it("charges another first price once, and takes no fee for joining off a bigger plan", async () => {
  const site = await openSite();
  const joins = { ...silver, first: money(4200) };
  const [asha, ravi] = [browserOf(site, "asha"), browserOf(site, "ravi")];
  const page = await asha.get((await asha.start(joins)).url);
  expect(page.text).toContain("To pay now £42.00");
  expect(page.text).toContain("Then £12.00 a month, from 10 April 2027 on");
  await asha.buy(joins, { days: 2, bounces: true });
  await site.advance(3 * day);
  await asha.buy(joins);
  await ravi.buy(joins);
  await site.advance(15 * day);
  // Half of the month is left: 1500 less 600, and none of the 3000 for joining.
  const upgrade = await ravi.payment(await ravi.buy({ ...gold, first: money(100) }));
  expect(upgrade?.amount.$money[0]).toBeGreaterThan(850);
  expect(upgrade?.amount.$money[0]).toBeLessThan(950);
  await site.advanceTo(at("2027-04-14T09:00"));
  expect(sorted(await charged(site)).filter((minorUnits) => minorUnits > 1000)).toEqual([
    1200, 3000, 4200, 4200,
  ]);
  await booksAgree(site);
});

it("moves from Silver to Gold for the difference, and gives it all back to both cards", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const first = await asha.buy(silver);
  await site.advanceTo(at("2027-03-25T21:00"));
  const { id, url } = await asha.start(gold);
  const page = await asha.get(url);
  expect(page.text).toContain('This takes the place of "Silver", which stops now.');
  // Half of the month is left: 1500 less 600. The hour of summer time makes a penny.
  await asha.payAt(url);
  const upgrade = await asha.payment(id);
  const paid = upgrade?.amount.$money[0] ?? 0;
  expect(paid).toBeGreaterThan(895);
  expect(paid).toBeLessThan(905);
  expect(await asha.plans()).toMatchObject([
    { title: "Gold", paidUntil: { $date: "2027-04-10T08:00:00.000Z" } },
  ]);
  expect(await site.has("asha", "workshops")).toBe(true);
  expect(eventsOf(site)).not.toContain("subscription.ended");
  expect(eventsOf(site)).not.toContain("access.ended");
  await booksAgree(site);

  await site.call("payments.refund", {
    payment: id,
    record: null,
    amount: null,
    keep: null,
    once: null,
  });
  await site.settleDown();
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await asha.payment(id)).toMatchObject({ status: "refunded", refunded: money(paid) });
  const old = (await asha.payment(first))?.refunded?.$money[0] ?? 0;
  expect(old).toBeGreaterThan(595);
  expect(old).toBeLessThan(605);
  expect(sorted((await site.bank.refunds()).map(({ minorUnits }) => minorUnits))).toEqual(
    sorted([old, paid]),
  );
  await booksAgree(site, 2);
  await site.advance(60 * day);
  expect(await charged(site)).toHaveLength(2);
});

it("waits with a smaller plan, and pays for Gold once when somebody comes back to it", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(gold);
  const smaller = await asha.start(silver);
  expect((await asha.get(smaller.url)).text).toContain("Nothing is charged today.");
  await asha.payAt(smaller.url);
  expect(await asha.plans()).toMatchObject([
    { title: "Silver", paidUntil: { $date: "2027-04-10T08:00:00.000Z" } },
  ]);
  expect(await site.has("asha", "workshops")).toBe(true);
  await site.advance(3 * day);
  await asha.payAt((await asha.start(gold)).url);
  expect(await asha.plans()).toMatchObject([{ title: "Gold" }]);
  expect(await charged(site)).toEqual([3000]);

  await asha.payAt((await asha.start(silver)).url);
  await site.advanceTo(at("2027-04-10T09:00"));
  expect(await charged(site)).toEqual([3000, 1200]);
  expect(await site.has("asha", "workshops")).toBe(false);
  expect(await site.has("asha", "videos")).toBe(true);
  expect(eventsOf(site).filter((name) => name.startsWith("subscription"))).toEqual([]);
  await site.advanceTo(at("2027-05-11T09:00"));
  expect(await charged(site)).toEqual([3000, 1200, 1200]);
  await booksAgree(site);
});

it("ends both plans when the money for the time that runs now goes back", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const paid = await asha.buy(gold);
  await asha.payAt((await asha.start(silver)).url);
  await site.call("payments.refund", {
    payment: paid,
    record: null,
    amount: null,
    keep: null,
    once: null,
  });
  await site.settleDown();
  expect(await asha.plans()).toEqual([]);
  expect(await site.has("asha", "videos")).toBe(false);
  await site.advance(60 * day);
  expect(await charged(site)).toEqual([3000]);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 3000 }]);
  await booksAgree(site, 1);
});

it("keeps the old plan if the buyer leaves or the payment for the new one fails", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(silver);
  await site.advanceTo(at("2027-04-09T09:00"));
  const { url } = await asha.start(gold);
  await asha.payAt(url, { days: 3, bounces: true });
  // The old one doesn't renew while the money for the new one is on its way.
  await site.advanceTo(at("2027-04-11T09:00"));
  expect(await charged(site)).toEqual([1200]);
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advanceTo(at("2027-04-13T09:00"));
  expect(await charged(site)).toEqual([1200, 1200]);
  expect(await asha.plans()).toMatchObject([{ title: "Silver", renewal: "automatic" }]);
  await booksAgree(site);
});

it("asks what happens to a plan beside the new one", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({ ...club, title: "Mornings", opens: { videos: "mornings" } });
  const { url } = await asha.start({ ...club, title: "Evenings", opens: { videos: "evenings" } });
  const unanswered = await asha.agree(url);
  expect(unanswered.text).toContain("Choose one of the two.");
  await asha.payAt(url, { answers: { beside: "stop" } });
  expect(await asha.plans()).toMatchObject([
    { title: "Mornings", renewal: "off" },
    { title: "Evenings", renewal: "automatic" },
  ]);
  await site.advanceTo(at("2027-04-11T09:00"));
  expect(await charged(site)).toEqual([1200, 1200, 1200]);
  expect(await asha.plans()).toMatchObject([{ title: "Evenings" }]);
  await booksAgree(site);
});

it("offers to stop a plan for what somebody owns by now, and charges nothing", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(gold);
  await asha.buy({ title: "All videos", opens: { videos: "all" }, amount: 9000 });
  const { url } = await asha.start(club);
  const page = await asha.agree(url);
  expect(page.location).toContain("/thanks");
  expect(await asha.plans()).toMatchObject([{ title: "Gold", renewal: "off" }]);
  expect(await charged(site)).toEqual([3000, 9000]);
});

it("keeps a stay's deposit in the currency of a plan that starts next month", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const record = { stays: await createRecord(site, "stays", { name: "Asha" }) };
  await asha.buy(club);
  const plan = await asha.buy({ ...club, for: record, email: "asha@home.example" });
  expect(await site.call("payments.list", { record })).toEqual([]);

  const deposit = { for: record, once: "deposit", title: "Deposit" };
  await expect(asha.start({ ...deposit, amount: 900_000, currency: "INR" })).rejects.toMatchObject({
    code: "invalid",
  });
  await asha.buy({ ...deposit, amount: 9000, currency: "GBP" });
  await site.advanceTo(at("2027-04-11T09:00"));
  expect(await asha.payment(plan)).toMatchObject({ status: "paid", amount: money(1200) });
});

it("hands a record from one buyer to another at the end of what is paid", async () => {
  const site = await openSite();
  const locker = await createRecord(site, "lockers", { number: 7 });
  const rent = {
    title: "Locker 7",
    every: "month",
    for: { lockers: locker },
    amount: 500,
  } as const;
  await browserOf(site, null, "ann").buy({ ...rent, email: "ann@home.example" });
  const ben = browserOf(site, null, "ben");
  const { url } = await ben.start({ ...rent, email: "ben@home.example" });
  const page = await ben.get(url);
  expect(page.text).toContain("Nothing is charged today.");
  expect(page.text).not.toContain("ann@home.example");
  await ben.payAt(url);
  await site.advanceTo(at("2027-04-11T09:00"));
  const paid = await site.call("payments.list", { record: { lockers: locker } });
  expect(paid).toMatchObject([
    { buyer: { email: "ann@home.example" } },
    { buyer: { email: "ben@home.example" } },
  ]);
  expect(
    await site.call("payments.list", { record: { lockers: locker } }, { visitor: ben.visitor }),
  ).toMatchObject([{ buyer: { email: "ben@home.example" } }]);
  // The record was there before anybody paid for it.
  expect(await listOf(site, "lockers")).toHaveLength(1);
  await booksAgree(site);
});

it("closes the bill of a plan that failed when another one takes its place", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(silver);
  await site.bank.feel({ charges: "declined" });
  await site.advanceTo(at("2027-04-11T09:00"));
  const link = /https:\S+\/pakshi\/pay\/\w+/u.exec(site.emails.at(-1)?.text ?? "")?.[0] ?? "";
  await asha.buy(gold);
  expect((await asha.get(link)).text).toContain("This payment was cancelled");
  // Silver had run out, so Gold is a whole new month.
  expect(await charged(site)).toEqual([1200, 3000]);
  await site.advance(8 * day);
  expect(await asha.plans()).toMatchObject([{ title: "Gold" }]);
  expect(await site.has("asha", "videos")).toBe(true);
  await booksAgree(site);
});

it("gives back the second of two changes that were paid in two tabs", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(silver);
  await site.advance(day);
  const tabs = [
    await asha.start(gold),
    await asha.start({ ...gold, every: "year", amount: 30_000 }),
  ];
  const checkouts = [];
  for (const { url } of tabs) checkouts.push(asha.checkoutIn(await asha.agree(url)) ?? "");
  for (const checkout of checkouts) await site.bank.pay(checkout);
  await site.advance(day);
  expect(await asha.plans()).toHaveLength(1);
  const [, monthly = 0, yearly = 0] = await charged(site);
  expect((await site.bank.refunds()).map(({ minorUnits }) => minorUnits)).toHaveLength(1);
  expect([monthly, yearly]).toContain((await site.bank.refunds())[0]?.minorUnits);
  expect(site.emails.at(-1)?.subject).toContain("Your money goes back");
  await booksAgree(site, 1);
});

it("starts one plan when somebody pays for a month and for a year in two tabs", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const tabs = [await asha.start(club), await asha.start({ ...club, every: "year", amount: 9000 })];
  const checkouts = [];
  for (const { url } of tabs) checkouts.push(asha.checkoutIn(await asha.agree(url)) ?? "");
  for (const checkout of checkouts) await site.bank.pay(checkout);
  await site.advance(day);
  expect(await asha.plans()).toHaveLength(1);
  expect(await site.bank.refunds()).toHaveLength(1);
  await booksAgree(site, 1);
});

it("gives back a change whose credit is gone by the time the money comes", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const month = await asha.buy(silver);
  await site.advance(day);
  const { url } = await asha.start(gold);
  const checkout = asha.checkoutIn(await asha.agree(url)) ?? "";
  await site.call("payments.refund", {
    payment: month,
    record: null,
    amount: null,
    keep: true,
    once: null,
  });
  await site.bank.pay(checkout);
  await site.advance(day);
  expect(await asha.plans()).toMatchObject([{ title: "Silver", renewal: "automatic" }]);
  expect(await site.bank.refunds()).toHaveLength(2);
  expect(await site.has("asha", "workshops")).toBe(false);
  await booksAgree(site, 2);
});

it("pays for days of a bigger plan with unused time that is worth more", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({ ...silver, every: "year", amount: 12_000 });
  const { id, url } = await asha.start(gold);
  const page = await asha.get(url);
  expect(page.text).toContain("Nothing is charged today.");
  await asha.payAt(url);
  expect(await asha.payment(id)).toMatchObject({ status: "paid", amount: money(0) });
  const paid = site.events.filter(({ name }) => name === "payment.paid");
  expect(paid.at(-1)?.event).toMatchObject({ payment: { id, amount: money(0) } });
  // A year of Silver is four months of Gold, counted in the 31 days of this one.
  expect(await asha.plans()).toMatchObject([{ title: "Gold", renewal: "automatic" }]);
  await site.advanceTo(at("2027-07-10T09:00"));
  expect(await charged(site)).toEqual([12_000]);
  await site.advanceTo(at("2027-07-14T09:00"));
  expect(await charged(site)).toEqual([12_000, 3000]);
  await booksAgree(site);
});

it("credits nothing while the bank still has the last payment", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(silver);
  await site.bank.feel({ chargeDays: 3 });
  await site.advanceTo(at("2027-04-11T09:00"));
  await site.bank.feel({ chargeDays: 0 });
  const { url } = await asha.start(gold);
  expect((await asha.get(url)).text).toContain("To pay on 10 May 2027");
  await asha.payAt(url);
  await site.advanceTo(at("2027-05-11T09:00"));
  expect(await charged(site)).toEqual([1200, 1200, 3000]);
  expect(await site.bank.refunds()).toEqual([]);
  expect(await asha.plans()).toMatchObject([{ title: "Gold" }]);
  await booksAgree(site);
});

it("starts the next plan at once when the renewal that it waited for fails", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(silver);
  await site.bank.feel({ charges: "declined", chargeDays: 3 });
  await site.advanceTo(at("2027-04-11T09:00"));
  await site.bank.feel({ charges: "paid", chargeDays: 0 });
  await asha.payAt((await asha.start(gold)).url);
  expect(await charged(site)).toEqual([1200]);
  await site.advanceTo(at("2027-04-14T09:00"));
  expect(await charged(site)).toEqual([1200, 3000]);
  expect(await asha.plans()).toMatchObject([{ title: "Gold", lastPaymentFailed: false }]);
  expect(await site.has("asha", "workshops")).toBe(true);
  await site.advance(10 * day);
  expect(await charged(site)).toEqual([1200, 3000]);
  await booksAgree(site);
});

/** Workshops paid in rupees until 10 April, courses paid in pounds until 25 April, and then both. */
async function agreeToBoth(site: TestSite) {
  const asha = browserOf(site, "asha");
  const monthly = { every: "month" } as const;
  await asha.buy({ ...monthly, title: "Workshops", opens: { workshops: "all" }, currency: "INR" });
  await site.advanceTo(at("2027-03-25T09:00"));
  await asha.buy({ ...monthly, title: "Courses", opens: { courses: "all" }, amount: 600 });
  const opens = { workshops: "all", courses: "all" };
  const { url } = await asha.start({ ...monthly, title: "Both", opens, amount: 3000 });
  expect((await asha.get(url)).text).toContain("To pay on 10 April 2027");
  await asha.payAt(url);
  return asha;
}

it("takes the time that is left of a plan off the first charge of one that starts later", async () => {
  const site = await openSite();
  const asha = await agreeToBoth(site);
  await site.advanceTo(at("2027-04-11T09:00"));
  const [, , both = 0] = await charged(site);
  // The date of the courses stays, so these are 15 of 31 days of £30, less the same of £6.
  expect(both).toBeGreaterThan(1155);
  expect(both).toBeLessThan(1170);
  expect(await asha.plans()).toMatchObject([
    { title: "Both", paidUntil: { $date: "2027-04-25T08:00:00.000Z" } },
  ]);
  await booksAgree(site);
});

it("keeps older plans open until the next one starts, also if that is paid before", async () => {
  const site = await openSite({ bankIs: warnsFirst });
  const asha = await agreeToBoth(site);
  await site.advanceTo(at("2027-04-07T10:00"));
  const link = linkIn(site);
  expect((await asha.get(link)).text).toContain("To pay now");
  await asha.payAt(link);
  await site.advanceTo(at("2027-04-10T07:00"));
  expect(await site.has("asha", "workshops")).toBe(true);
  expect(await site.has("asha", "courses")).toBe(true);
  await site.advanceTo(at("2027-04-20T09:00"));
  expect(await site.has("asha", "workshops")).toBe(true);
  expect(await site.has("asha", "courses")).toBe(true);
  expect(await asha.plans()).toMatchObject([
    { title: "Both", paidUntil: { $date: "2027-04-25T08:00:00.000Z" } },
  ]);
  const [, , both = 0] = await charged(site);
  expect(both).toBeGreaterThan(1155);
  expect(both).toBeLessThan(1170);
  await booksAgree(site);
});

it("leaves the time that is left of a plan alone if the later one is never paid", async () => {
  const site = await openSite();
  const asha = await agreeToBoth(site);
  await site.bank.feel({ charges: "declined" });
  await site.advanceTo(at("2027-04-18T09:00"));
  expect(await site.has("asha", "workshops")).toBe(false);
  expect(await site.has("asha", "courses")).toBe(true);
  expect(await asha.plans()).toMatchObject([{ title: "Courses", renewal: "off" }]);
  await site.advanceTo(at("2027-04-26T09:00"));
  expect(await site.has("asha", "courses")).toBe(false);
  expect(await charged(site)).toEqual([1000, 600]);
  await booksAgree(site);
});

it("starts a bigger plan now although the renewal of the old one was asked for", async () => {
  const { site, asha } = await askedEarly(silver);
  const { url } = await asha.start(gold);
  const page = await asha.get(url);
  expect(page.text).toContain('This takes the place of "Silver", which stops now.');
  expect(page.text).toContain("from 10 April 2027 on");
  await asha.payAt(url);
  for (const time of ["2027-04-09T03:00", "2027-04-10T09:00", "2027-04-20T09:00"]) {
    await site.advanceTo(at(time));
    expect(await site.has("asha", "workshops")).toBe(true);
  }
  expect(await asha.plans()).toMatchObject([
    { title: "Gold", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
  // The month of Silver that never began.
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 1200 }]);
  await booksAgree(site, 1);
});

it("starts a smaller plan when the paid time ends although the renewal was asked for", async () => {
  const { site, asha } = await askedEarly(gold);
  const manage = (await asha.plans())[0]?.manageUrl ?? "";
  const { url } = await asha.start(silver);
  const page = await asha.get(url);
  expect(page.text).toContain("To pay on 10 April 2027");
  expect(page.text).toContain('This takes the place of "Gold", which stops on 10 April 2027.');
  await asha.payAt(url);
  expect((await asha.get(manage)).text).toContain("It ends on 10 April 2027.");
  await site.settleDown();
  // That bank keeps no card while there is nothing to pay, so the first payment has a link.
  await asha.payAt(linkIn(site));
  await site.advanceTo(at("2027-04-10T09:00"));
  expect(await site.has("asha", "workshops")).toBe(false);
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advanceTo(at("2027-04-20T09:00"));
  expect(await asha.plans()).toMatchObject([
    { title: "Silver", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
  expect(sorted(await charged(site))).toEqual([1200, 3000, 3000]);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 3000 }]);
  await booksAgree(site, 1);
});

it("keeps to the dates on the page when the next month begins before the buyer agrees", async () => {
  const { site, asha } = await askedEarly(gold);
  await site.advanceTo(at("2027-04-10T07:50"));
  const { url } = await asha.start(silver);
  const page = await asha.get(url);
  expect(page.text).toContain('"Gold", which stops on 10 April 2027.');
  site.sleepUntil(at("2027-04-10T08:05"));
  await asha.press(url, page);
  await site.settleDown();
  await asha.payAt(linkIn(site));
  await site.advanceTo(at("2027-04-20T09:00"));
  expect(sorted(await charged(site))).toEqual([1200, 3000, 3000]);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 3000 }]);
  expect(await site.has("asha", "workshops")).toBe(false);
  await booksAgree(site, 1);
});

it("gives back a change of plan if the old one was renewed while the buyer paid", async () => {
  const { site, asha } = await askedEarly(silver, 1);
  const { url } = await asha.start(gold);
  const checkout = asha.checkoutIn(await asha.agree(url)) ?? "";
  await site.advance(20 * minute);
  // The money for Silver arrives before that for Gold.
  site.sleepUntil(at("2027-04-09T19:05"));
  const [renewal] = await site.bank.charges();
  await notify(site, { id: renewal?.id ?? "" });
  await site.settleDown();
  await site.bank.pay(checkout);
  await site.advanceTo(at("2027-04-20T09:00"));
  expect(await asha.plans()).toMatchObject([
    { title: "Silver", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
  await booksAgree(site, (await charged(site)).length - 2);
});

it("gives back a plan that was paid ahead when another one takes its place before it starts", async () => {
  const site = await openSite({ bankIs: warnsFirst });
  const asha = browserOf(site, "asha");
  await asha.buy(gold);
  await asha.payAt((await asha.start(silver)).url);
  await site.advanceTo(at("2027-04-07T10:00"));
  await asha.payAt(linkIn(site));
  expect(await charged(site)).toEqual([3000, 1200]);
  await asha.payAt((await asha.start(gold)).url);
  await site.advance(minute);
  expect(await asha.plans()).toMatchObject([{ title: "Gold" }]);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 1200 }]);
  await booksAgree(site, 1);
});

it("starts Silver when a pending Gold debit never reached the bank", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(gold);
  await site.advanceTo(at("2027-04-10T07:59"));
  await site.bank.feel({ answers: false });
  await site.advanceTo(at("2027-04-10T08:01"));
  await site.bank.feel({ answers: true });
  await asha.buy(silver);
  await site.advanceTo(at("2027-04-11T09:00"));
  expect(await site.has("asha", "videos")).toBe(true);
  expect(await site.has("asha", "workshops")).toBe(false);
  expect(await charged(site)).toEqual([3000, 1200]);
  expect(await asha.plans()).toMatchObject([{ title: "Silver", renewal: "automatic" }]);
});
