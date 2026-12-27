import { expect, it } from "vitest";

import { browserOf, createRecord } from "../people.ts";
import { day, openSite } from "../site.ts";
import { at, charged, club, linkIn } from "../subscriptions.ts";

it.each(["before checkout", "at the bank"])(
  "recovers a school payment without restarting the cancelled membership from a backup %s",
  async (snapshot) => {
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
    if (snapshot === "at the bank") {
      if (!asha.checkoutIn(await asha.agree(monthly.url))) throw new Error("No bank checkout");
    }
    const restore = await site.backUp();
    await asha.payAt(monthly.url);
    const [plan] = await asha.plans();
    if (!plan) throw new Error("No plan to cancel");
    await site.call("payments.cancel", { id: plan.id }, { visitor: asha.visitor });
    expect(await asha.plans()).toMatchObject([{ renewal: "off" }]);

    await restore();
    await site.advance(day);
    expect(await site.staff("money.payment", { id: monthly.id })).toMatchObject({
      standing: "paid",
    });
    site.emails.length = 0;
    await site.advance(34 * day);
    expect(await site.bank.payments()).toMatchObject([{ minorUnits: 1200, currency: "GBP" }]);
    expect(site.emails).toEqual([]);
  },
);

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
  expect(await asha.plans()).toMatchObject([{ renewal: "held", lastPaymentFailed: false }]);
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

it("keeps a restored renewal on hold when the same provider loses its keys", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  const restore = await site.backUp();
  const [plan] = await asha.plans();
  if (!plan) throw new Error("No plan to cancel");
  await asha.send(plan.manageUrl, [["do", "stop"]]);
  expect(await asha.plans()).toMatchObject([{ renewal: "off" }]);

  site.retireProvider("pretend");
  await restore();
  const restored = await asha.plans();
  site.emails.length = 0;
  await site.advance(35 * day);
  expect(site.emails).toEqual([]);
  expect(restored).toMatchObject([{ renewal: "held" }]);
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

it("requires the buyer to approve a fresh recurring agreement after each restore", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  const [plan] = await asha.plans();
  if (!plan) throw new Error("No membership to renew");
  const manage = plan.manageUrl;
  const restore = await site.backUp();
  const authorize = async () => {
    const page = await asha.get(manage);
    expect(page.text).toMatch(/automatic renewal.*£12\.00 a month/iu);
    const id = asha.checkoutIn(await asha.send(manage, [["do", "authorize"]]));
    if (!id) throw new Error("No bank approval page");
    return id;
  };
  await restore();
  const earlier = await authorize();
  await site.bank.pay(earlier);
  await asha.get(`${manage}/back`);
  expect(await asha.plans()).toMatchObject([{ renewal: "automatic" }]);

  await restore();
  const ben = browserOf(site, "ben");
  expect(ben.checkoutIn(await ben.send(manage, [["do", "authorize"]]))).toBeNull();
  expect(asha.checkoutIn(await asha.send(manage, [["do", "card"]]))).toBeNull();
  const current = await authorize();
  await asha.get(`${manage}/back`);
  expect(await asha.plans()).toMatchObject([{ renewal: "held" }]);
  await site.bank.pay(current);
  await asha.get(`${manage}/back`);
  await asha.get(`${manage}/back`);
  await site.advanceTo(at("2027-04-11T09:00"));
  expect(await site.bank.charges()).toMatchObject([
    { method: `card-of-${current}`, minorUnits: 1200, currency: "GBP" },
  ]);
  expect(await asha.plans()).toMatchObject([
    { renewal: "automatic", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
});

it("recovers a debit the bank received after the backup without submitting another", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.advanceTo(at("2027-04-10T07:59"));
  await site.bank.feel({ answers: false });
  await site.advance(day);
  const restore = await site.backUp();
  await site.bank.feel({ answers: true });
  await site.advance(day);
  expect(await charged(site)).toEqual([1200, 1200]);

  await restore();
  await site.advance(day);
  expect(await asha.plans()).toMatchObject([
    { paidUntil: { $date: "2027-05-10T08:00:00.000Z" }, renewal: "held" },
  ]);
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advanceTo(at("2027-05-11T09:00"));
  expect(await site.bank.charges()).toHaveLength(1);
  expect(await site.bank.refunds()).toEqual([]);
});

it("keeps a card setup opened before the backup from authorizing new debits", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  const [plan] = await asha.plans();
  if (!plan) throw new Error("No membership to renew");
  const checkout = asha.checkoutIn(await asha.send(plan.manageUrl, [["do", "card"]]));
  if (!checkout) throw new Error("No bank setup page");
  const restore = await site.backUp();
  await site.bank.pay(checkout);
  await asha.get(`${plan.manageUrl}/back`);
  await asha.send(plan.manageUrl, [["do", "stop"]]);
  await restore();
  await site.advance(day);
  expect(await asha.plans()).toMatchObject([{ renewal: "held" }]);
  await site.advance(34 * day);
  expect(await site.bank.charges()).toEqual([]);
});

it("credits cash recorded by staff without unlocking the restored card", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.bank.feel({ charges: "wants_buyer" });
  await site.advanceTo(at("2027-04-10T09:00"));
  const { items } = await site.staff("money.payments", { search: "", show: "bills", cursor: null });
  const [bill] = items;
  if (!bill) throw new Error("No renewal bill");
  const restore = await site.backUp();
  await restore();
  await site.bank.feel({ charges: "paid" });
  await site.staff("money.record", {
    payment: bill.id,
    way: "cash",
    day: "2027-04-10",
    buyer: null,
  });
  await site.settleDown();
  expect(site.emails.at(-1)?.text).toContain("Automatic renewal is on hold");
  expect(await asha.plans()).toMatchObject([
    { renewal: "held", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
  await site.advanceTo(at("2027-05-11T09:00"));
  expect(await charged(site)).toEqual([1200]);
});

it("keeps a recorded cancellation off and requires fresh approval to resume debits", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  const [plan] = await asha.plans();
  if (!plan) throw new Error("No plan to cancel");
  await asha.send(plan.manageUrl, [["do", "stop"]]);
  const restore = await site.backUp();
  await restore();
  expect(await asha.plans()).toMatchObject([{ renewal: "off" }]);
  await asha.send(plan.manageUrl, [["do", "keep"]]);
  expect(await asha.plans()).toMatchObject([{ renewal: "held" }]);
  await site.advance(35 * day);
  expect(await site.bank.charges()).toEqual([]);
});
