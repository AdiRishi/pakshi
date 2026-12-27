import { expect, it } from "vitest";

import { browserOf, createRecord } from "../people.ts";
import { day, openSite } from "../site.ts";
import { at, charged, club, linkIn } from "../subscriptions.ts";

it("recovers a school payment without restarting the membership cancelled after the backup", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const stay = await createRecord(site, "stays", { name: "Asha" });
  const monthly = await asha.start({
    title: "Music school",
    for: { stays: stay },
    email: "asha@home.example",
    every: "month",
    amount: 1200,
  });
  const restore = await site.backUp();
  await asha.payAt(monthly.url);
  const [plan] = await asha.plans();
  if (!plan) throw new Error("No plan to cancel");
  await site.call("payments.cancel", { id: plan.id }, { visitor: asha.visitor });
  expect(await asha.plans()).toMatchObject([{ renewal: "off" }]);

  await restore();
  await site.advance(day);
  expect(await site.staff("money.payment", { id: monthly.id })).toMatchObject({ standing: "paid" });
  site.emails.length = 0;
  await site.advance(34 * day);
  expect(await site.bank.payments()).toMatchObject([{ minorUnits: 1200, currency: "GBP" }]);
  expect(site.emails).toEqual([]);
});

it("renews only the new member when a restored active membership lost its cancellation", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  const restore = await site.backUp();
  const [plan] = await asha.plans();
  if (!plan) throw new Error("No plan to cancel");
  await asha.send(plan.manageUrl, [["do", "stop"]]);
  expect(await asha.plans()).toMatchObject([{ renewal: "off" }]);

  await restore();
  const ben = browserOf(site, "ben");
  await ben.buy(club);
  const checkout = (await site.bank.checkouts()).find(({ email }) => email === "ben@home.example");
  await site.advanceTo(at("2027-04-10T07:59"));
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advanceTo(at("2027-04-11T09:00"));
  expect(await site.bank.charges()).toMatchObject([
    { method: `card-of-${checkout?.id}`, minorUnits: 1200, currency: "GBP" },
  ]);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await ben.plans()).toMatchObject([{ paidUntil: { $date: "2027-05-10T08:00:00.000Z" } }]);
});

it("credits a renewal proved by the bank without authorizing the following month", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  const restore = await site.backUp();
  await site.advanceTo(at("2027-04-11T09:00"));
  expect(await charged(site)).toEqual([1200, 1200]);

  await restore();
  await site.advance(day);
  expect(await asha.plans()).toMatchObject([
    { paidUntil: { $date: "2027-05-10T08:00:00.000Z" }, lastPaymentFailed: false },
  ]);
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advanceTo(at("2027-05-11T09:00"));
  expect(await charged(site)).toEqual([1200, 1200]);
  expect(await site.bank.refunds()).toEqual([]);
});

it("does not submit a queued debit that the bank never received before restore", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.advanceTo(at("2027-04-10T07:59"));
  await site.bank.feel({ answers: false });
  await site.advance(day);
  expect(await site.staff("money.alerts", {})).toHaveLength(1);
  const restore = await site.backUp();
  await site.bank.feel({ answers: true });
  await restore();
  await site.advance(day);
  expect(await site.bank.charges()).toEqual([]);
  expect(await charged(site)).toEqual([1200]);
});

it("still sends a Mauritian school's renewal link after a restore", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({ ...club, currency: "MUR", amount: 150_000 });
  const restore = await site.backUp();
  await restore();
  await site.advanceTo(at("2027-04-08T09:00"));
  await asha.payAt(linkIn(site));
  expect(await asha.plans()).toMatchObject([
    { renewal: "by_link", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
  expect(await charged(site)).toEqual([150_000, 150_000]);
  expect(await site.bank.charges()).toEqual([]);
});
