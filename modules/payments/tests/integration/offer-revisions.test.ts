import { expect, it } from "vitest";

import { browserOf, createRecord, notify } from "../people.ts";
import { day, money, openSite } from "../site.ts";
import { at, charged, club } from "../subscriptions.ts";

async function membership() {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const id = await createRecord(site, "stays", { name: "Asha" });
  const monthly = { ...club, for: { stays: id }, email: "asha@home.example" };
  const annual = { ...monthly, every: "year", amount: 12_000 } as const;
  return { site, asha, monthly, annual };
}

it("charges £120 once in the first year when the buyer switches from £12 monthly before paying", async () => {
  const { site, asha, monthly, annual } = await membership();
  await asha.start(monthly);
  await asha.buy(annual);
  await site.advance(34 * day);
  expect(await charged(site)).toEqual([12_000]);
  expect(await asha.plans()).toMatchObject([
    { every: "year", amount: money(12_000), paidUntil: { $date: "2028-03-10T09:00:00.000Z" } },
  ]);
  await site.advanceTo(at("2028-03-10T08:59"));
  expect(await charged(site)).toEqual([12_000]);
  await site.advanceTo(at("2028-03-10T09:00"));
  expect(await charged(site)).toEqual([12_000, 12_000]);
});

it("returns a late monthly payment without starting the replacement annual membership", async () => {
  const { site, asha, monthly, annual } = await membership();
  await site.bank.feel({ closes: false });
  const first = await asha.start({ ...monthly, title: "Monthly membership" });
  const checkout = asha.checkoutIn(await asha.agree(first.url));
  if (!checkout) throw new Error("Missing monthly checkout");
  const next = await asha.start(annual);
  await site.bank.pay(checkout, { days: 2 });
  await site.advance(day);
  expect(await site.staff("money.payment", { id: next.id })).toMatchObject({ standing: "open" });
  const waiting = await asha.agree(next.url);
  expect(waiting.location).toBeNull();
  expect(waiting.text).toContain("£120.00");
  expect(asha.checkoutIn(waiting)).toBeNull();
  await site.advance(2 * day);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 1200, currency: "GBP" }]);
  expect(site.emails.at(-1)).toMatchObject({
    to: "asha@home.example",
    subject: expect.stringContaining("Monthly membership"),
    text: expect.stringContaining("£12.00"),
  });
  expect(await asha.plans()).toEqual([]);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await site.staff("money.payment", { id: next.id })).toMatchObject({
    amount: money(12_000),
    standing: "open",
  });
  await asha.payAt(next.url);
  expect(await site.has("asha", "videos")).toBe(true);
  expect(await asha.plans()).toMatchObject([{ every: "year", amount: money(12_000) }]);
});

it("leaves a restored annual offer unpaid when the bank only saw a later monthly checkout", async () => {
  const { site, asha, monthly, annual } = await membership();
  const { id } = await asha.start(annual);
  const restore = await site.backUp();
  await asha.buy(monthly);
  await restore();
  await site.advance(2 * day);
  expect(await site.staff("money.payment", { id })).toMatchObject({
    amount: money(12_000),
    standing: "open",
  });
  expect(await asha.plans()).toEqual([]);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { words: expect.stringContaining("£12.00") },
  ]);
});

it("does not count a monthly payment towards an equally priced annual offer after a restore", async () => {
  const { site, asha, monthly, annual } = await membership();
  await asha.start({ ...monthly, amount: 900 });
  const restore = await site.backUp();
  await asha.buy(monthly);
  await restore();
  const next = await asha.start({ ...annual, amount: 1200 });
  await site.advance(2 * day);
  expect(await site.staff("money.payment", { id: next.id })).toMatchObject({ standing: "open" });
  expect(await asha.plans()).toEqual([]);
  expect(await site.bank.refunds()).toEqual([]);
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { words: expect.stringContaining("£12.00") },
  ]);
});

it("collects the revised introductory price and final instalment for the chosen course", async () => {
  const { site, asha, monthly } = await membership();
  const course = { ...monthly, once: "tuition", times: 3, first: money(600) };
  await asha.start(course);
  await asha.buy({
    ...course,
    every: "quarter",
    times: 2,
    amount: 600_000,
    currency: "INR",
    first: money(150_000, "INR"),
    opens: { workshops: "all" },
  });
  expect(await site.has("asha", "workshops")).toBe(true);
  expect(await site.has("asha", "videos")).toBe(false);
  await site.advanceTo(at("2027-06-09T09:00"));
  expect(await site.bank.payments()).toMatchObject([{ minorUnits: 150_000, currency: "INR" }]);
  await site.advanceTo(at("2027-09-11T09:00"));
  expect(await site.bank.payments()).toMatchObject([
    { minorUnits: 150_000, currency: "INR" },
    { minorUnits: 600_000, currency: "INR" },
  ]);
  expect(await asha.plans()).toMatchObject([{ renewal: "paid", parts: { paid: 2, of: 2 } }]);
});

it("checks a recovered checkout against the offered amount even when the reference matches", async () => {
  const site = await openSite({
    bankIs: (bank) => ({
      open: (checkout) => bank.open({ ...checkout, amount: { minorUnits: 1200, currency: "GBP" } }),
    }),
  });
  const asha = browserOf(site, "asha");
  const annual = await asha.start({ ...club, every: "year", amount: 12_000 });
  const restore = await site.backUp();
  const checkout = asha.checkoutIn(await asha.agree(annual.url));
  if (!checkout) throw new Error("Missing annual checkout");
  const paidAt = site.now();
  await site.bank.pay(checkout);
  await restore();
  await site.advance(day);
  expect(await notify(site, { id: checkout })).toBe(200);
  await site.settleDown();
  expect(await asha.payment(annual.id)).toMatchObject({ status: "unpaid", amount: money(12_000) });
  expect(await site.has("asha", "videos")).toBe(false);
  const reference = `checkout/${checkout}`;
  expect(await site.staff("money.payment", { id: annual.id })).toMatchObject({
    agreed: { price: money(12_000) },
    retained: money(0),
    attempts: [{ amount: money(12_000), receipts: [{ reference, amount: money(1200), paidAt }] }],
  });
  const alerts = await site.staff("money.alerts", {});
  expect(alerts).toMatchObject([{ payment: annual.id, words: expect.stringContaining("£12.00") }]);
  expect(alerts[0]?.words).toContain("£120.00");
  expect(alerts[0]?.words).toContain(reference);
});

it("requires a fresh checkout when a one-off course bill gets a named recipient", async () => {
  const { site, asha, monthly } = await membership();
  const bill = {
    title: "Singing course",
    for: monthly.for,
    once: "course",
    opens: { videos: "all" },
    amount: 5000,
  } as const;
  await site.bank.feel({ closes: false });
  const first = await asha.start(bill);
  const checkout = asha.checkoutIn(await asha.agree(first.url));
  if (!checkout) throw new Error("Missing course checkout");
  const next = await asha.start({ ...bill, email: "ben@home.example" });
  await site.bank.pay(checkout);
  await site.advance(day);
  expect(await site.has("ben", "videos")).toBe(false);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 5000 }]);
  await asha.payAt(next.url);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await site.has("ben", "videos")).toBe(true);
  expect(await asha.plans()).toEqual([]);
});
