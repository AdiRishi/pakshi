import { accounts } from "@repo/accounts/contract";
import { tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import type { SavedMethod } from "../../src/provider/index.ts";
import { browserOf, business, createRecord, type SeenPage } from "../people.ts";
import { day, money, openSite, type Sale } from "../site.ts";

type Browser = ReturnType<typeof browserOf>;
const gone = { code: "not_found" };

/** A bill for a record of the business, which two people can open at the same time. */
async function openBill(sale: Sale = {}) {
  const site = await openSite();
  const stay = await createRecord(site, "stays", { name: "Loft" });
  const { id, url } = await business(site).start({
    title: "The rest",
    for: { stays: stay },
    ...(sale.every === undefined && { once: "rest" }),
    ...sale,
  });
  const comeBack = async (who: Browser) => {
    await who.get(`${new URL(url).pathname}/back`);
    await site.settleDown();
  };
  const [anna, ben] = [browserOf(site, null, "guest-a"), browserOf(site, null, "guest-b")];
  return { site, id, url, comeBack, anna, ben };
}
/** The link for what is owed, on the page of a plan. */
const payLinkIn = ({ html }: SeenPage) => /href="([^"]*\/pakshi\/pay\/\w+)"/u.exec(html)?.[1] ?? "";
const typed = (name: string) => ({ email: `${name}@home.example` });

it("sells a bill that names nobody to whoever pays it", async () => {
  const { site, id, url, comeBack, anna, ben } = await openBill();
  const hers = anna.checkoutIn(await anna.agree(url, typed("anna"))) ?? "";
  const his = ben.checkoutIn(await ben.agree(url, typed("ben"))) ?? "";
  // Only one of them can pay it.
  expect(await site.bank.pay(hers)).toBe(false);
  expect(await site.bank.pay(his)).toBe(true);
  await comeBack(anna);

  expect(await anna.payment(id)).toBeNull();
  await expect(anna.refund(id)).rejects.toMatchObject(gone);
  expect(await ben.payment(id)).toMatchObject({ status: "paid", buyer: typed("ben") });
  expect(site.emails.map(({ to }) => to)).toEqual(["ben@home.example"]);
  await ben.refund(id);
});

it.each([
  ["at once", {}, "paid"],
  ["after days", { days: 2 }, "processing"],
] as const)("changes no hands when somebody agrees after money that comes %s", async (...row) => {
  const [, how, status] = row;
  const { site, id, url, anna, ben } = await openBill();
  const page = await ben.get(url);
  await site.bank.pay(anna.checkoutIn(await anna.agree(url, typed("anna"))) ?? "", how);
  // Pakshi hasn't heard of the money yet.
  expect(await ben.press(url, page, typed("ben"))).toMatchObject({ status: 303 });
  await site.settleDown();
  expect(await anna.payment(id)).toMatchObject({ status });
  await site.advance(3 * day);

  expect(await ben.payment(id)).toBeNull();
  await expect(ben.refund(id)).rejects.toMatchObject(gone);
  expect(await anna.payment(id)).toMatchObject({ status: "paid", buyer: typed("anna") });
  expect(await site.bank.payments()).toHaveLength(1);
});

it("shows a bill at once to the account whose address the business wrote on it", async () => {
  const { site, id, url, anna } = await openBill(typed("member"));
  const member = browserOf(site, "member");
  expect(await member.payment(id)).toMatchObject({ status: "unpaid", accountId: "member" });
  await anna.payAt(url);
  expect(await member.payment(id)).toMatchObject({ status: "paid", buyer: typed("member") });
  await expect(anna.refund(id)).rejects.toMatchObject(gone);

  // Somebody who types the address gives nothing to its owner.
  const gift = await anna.start({ title: "A gift", ...typed("member") });
  expect(await member.payment(gift.id)).toBeNull();
});

it("opens a course in the account that the bill names, whoever pays", async () => {
  const site = await openSite();
  const sale = { title: "Singing", opens: { videos: "all" }, amount: 5000 } as const;
  const bill = await business(site).start({ ...sale, ...typed("member") });
  // Her father has no account, and pays without one.
  const father = browserOf(site, null, "guest-a");
  const { text } = await father.get(bill.url);
  expect(text).toContain("You pay this for somebody else. It goes to their account.");
  expect(text).not.toContain("member");
  await father.payAt(bill.url);
  expect(await father.payment(bill.id)).toMatchObject({ status: "paid", buyer: null });
  expect(await site.has("member", "videos")).toBe(true);

  // Ann has never signed in, and the course waits there for her.
  const other = await business(site).start({ ...sale, ...typed("ann") });
  const eve = browserOf(site, "eve");
  await eve.payAt(other.url);
  expect(await eve.payment(other.id)).toMatchObject({ status: "paid", buyer: null });
  expect(await site.has("eve", "videos")).toBe(false);
  expect(await site.has("ann", "videos")).toBe(true);
  expect(await browserOf(site, "ann").payment(other.id)).toMatchObject({ accountId: "ann" });
});

it("shows the payer a pending refund and its completion without the recipient's details", async () => {
  const { site, id, url, anna } = await openBill({
    ...typed("member"),
    metadata: { note: "private" },
  });
  await anna.payAt(url);
  await site.bank.feel({ refunds: "refused" });
  await site.call("payments.refund", {
    payment: id,
    record: null,
    amount: money(400),
    keep: true,
    once: "late",
  });
  await site.settleDown();
  const receipt = {
    id,
    title: "The rest",
    amount: money(1000),
    status: "paid",
    refunded: money(400),
    disputed: money(0),
    paidAt: expect.anything(),
    buyer: null,
  };
  expect(await anna.payment(id)).toEqual({
    ...receipt,
    goingBack: money(400),
    confirmed: money(0),
  });
  expect(await browserOf(site, "eve").payment(id)).toBeNull();
  await site.bank.feel({ refunds: "done" });
  await site.advance(day);
  expect(await anna.payment(id)).toEqual({
    ...receipt,
    goingBack: money(0),
    confirmed: money(400),
  });
  await expect(anna.refund(id)).rejects.toMatchObject(gone);
});

it("starts a free month only for the owner of the plan, who gives a card", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const { url } = await asha.start({
    title: "The club",
    every: "month",
    opens: { videos: "all" },
    first: money(0),
  });
  const other = await browserOf(site, null, "guest-a").get(url);
  expect(other.location).toContain("/pakshi/sign-in?returnTo=");
  expect((await browserOf(site, "eve").get(url)).status).toBe(403);
  await asha.payAt(url);
  expect(await asha.plans()).toMatchObject([{ renewal: "automatic" }]);
});

it("rejects an invalid email or a display name in the address field", async () => {
  const site = await openSite();
  for (const email of ["not an address", "Ann <ann@home.example>"])
    await expect(business(site).start({ title: "A gift", email })).rejects.toMatchObject({
      code: "invalid",
      fields: ["email"],
    });
});

it("shows another payer only a recipient name supplied by the business", async () => {
  const site = await openSite({ names: { member: "Private name" } });
  const sale = { title: "Club", every: "month" } as const;
  const privateBill = await browserOf(site, "member").start(sale);
  const father = browserOf(site, null, "guest-a");
  expect((await site.staff("money.payment", { id: privateBill.id })).buyer.name).toBe(
    "Private name",
  );
  expect((await father.get(privateBill.url)).text).not.toContain("Private name");
  const horse = await createRecord(site, "horses", { name: "Star", accountId: "member" });
  const { url } = await business(site).start({
    ...sale,
    for: { horses: horse },
    buyer: { name: "Ann", email: "member@home.example", place: null },
  });
  expect((await father.get(url)).text).toContain("Ann");
});

it("tells whoever tried to pay that their bank said no", async () => {
  const { site, url, anna } = await openBill();
  await anna.payAt(url, { answers: typed("anna"), days: 2, bounces: true });
  await site.advance(3 * day);
  expect(site.emails.map(({ to }) => to)).toEqual(["anna@home.example"]);
});

it("leaves a child's bill with the child when the grandmother pays", async () => {
  const { site, id, url, anna } = await openBill(typed("child"));
  // Anna leaves the page of the bank.
  await anna.agree(url);
  const grandmother = browserOf(site, "grandmother");
  await grandmother.payAt(url);
  expect(await grandmother.payment(id)).toMatchObject({
    status: "paid",
    buyer: null,
  });
  for (const who of [grandmother, anna]) await expect(who.refund(id)).rejects.toMatchObject(gone);
  expect(await anna.payment(id)).toBeNull();
  expect(site.emails.map(({ to }) => to)).toEqual(["child@home.example"]);
});

it("gives a guest nothing of what an account paid after them", async () => {
  const { site, id, url, anna } = await openBill(typed("asha"));
  await anna.agree(url);
  const asha = browserOf(site, "asha", "guest-a");
  await asha.payAt(url);
  expect(await anna.payment(id)).toBeNull();
  await expect(anna.refund(id)).rejects.toMatchObject(gone);
  await asha.refund(id);
});

it("leaves a plan with whoever has the card", async () => {
  const { site, id, url, anna, ben } = await openBill({ every: "month", ...typed("family") });
  await anna.agree(url);
  await ben.payAt(url);
  await site.advance(32 * day);
  expect(await site.bank.payments()).toHaveLength(2);
  expect(await anna.plans()).toEqual([]);
  await expect(anna.refund(id)).rejects.toMatchObject(gone);
  const [plan] = await ben.plans();
  await site.call("payments.cancel", { id: plan?.id ?? "" }, { visitor: ben.visitor });
});

it("lets a browser without a cookie find what it paid, and nobody from before", async () => {
  const { site, id, url, comeBack, anna } = await openBill();
  await anna.agree(url, typed("anna"));
  const fresh = browserOf(site, null);
  const page = await fresh.agree(url, typed("ben"));
  await site.bank.pay(fresh.checkoutIn(page) ?? "");
  await comeBack(fresh);
  expect(page.guest).not.toBeNull();
  expect(await browserOf(site, null, page.guest).payment(id)).toMatchObject({ status: "paid" });
  for (const who of [anna, fresh]) expect(await who.payment(id)).toBeNull();
});

it("gives an account the bills that the business wrote to its address", async () => {
  const { site, id, url, anna } = await openBill(typed("asha"));
  await anna.payAt(url);
  // Somebody else typed her address, which can be a slip or a lie.
  const other = await anna.start({ title: "A gift", ...typed("asha") });
  const signIn = (account: string, guest: string | null) =>
    site.during(tell(accounts, "moved", { guest, account, ...typed(account) }));
  await signIn("asha", null);
  const asha = browserOf(site, "asha");
  expect(await asha.payment(id)).toMatchObject({ status: "paid", accountId: "asha" });
  expect(await asha.payment(other.id)).toBeNull();
  await asha.refund(id);
});

it("takes one month from somebody who pays for the plan of another person", async () => {
  const { site, url, anna, ben } = await openBill({
    every: "month",
    metadata: { inside: "note" },
    ...typed("ben"),
  });
  await ben.payAt(url);
  await site.bank.feel({ charges: "declined" });
  await site.advance(32 * day);
  await site.bank.feel({ charges: "paid" });
  const [plan] = await ben.plans();
  const manage = await ben.get(plan?.manageUrl ?? "");
  const link = payLinkIn(manage);

  const page = await anna.get(link);
  expect(page.text).toContain("This pays one month. Your card isn't kept");
  expect(page.text).not.toContain("until you stop it");
  await anna.payAt(link);
  const { items } = await site.call("payments.all", {
    from: null,
    until: null,
    accountId: null,
    cursor: null,
  });
  const renewal = items.find(({ renewal }) => renewal);
  assert.isDefined(renewal);
  const seen = await anna.payment(renewal.id);
  // As in a list of what somebody else paid, so nothing here lets her stop his plan.
  expect(seen).toEqual({
    id: renewal.id,
    title: "The rest",
    amount: { $money: [1000, "GBP"] },
    status: "paid",
    refunded: null,
    goingBack: money(0),
    confirmed: money(0),
    disputed: money(0),
    paidAt: expect.anything(),
    buyer: null,
  });
  expect(await ben.plans()).toMatchObject([{ renewal: "by_link", lastPaymentFailed: false }]);
  const paid = await site.bank.payments();
  await site.advance(35 * day);
  expect(await site.bank.payments()).toEqual(paid);
});

it("keeps no card for a plan that became somebody else's while its first month was paid", async () => {
  const { site, id, url, comeBack, ben } = await openBill({ every: "month", ...typed("family") });
  const checkout = ben.checkoutIn(await ben.agree(url)) ?? "";
  await site.during(
    tell(accounts, "moved", { guest: null, account: "family", ...typed("family") }),
  );
  await site.bank.pay(checkout);
  await comeBack(ben);
  expect(await ben.payment(id)).toMatchObject({ status: "paid", buyer: null });
  const family = browserOf(site, "family");
  expect(await family.plans()).toMatchObject([{ renewal: "by_link" }]);
  await site.advance(40 * day);
  expect(await site.bank.payments()).toHaveLength(1);
});

it("lets somebody who paid as a guest read it once they sign in", async () => {
  const { site, id, url, ben } = await openBill(typed("child"));
  await ben.payAt(url);
  await site.during(tell(accounts, "moved", { guest: "guest-b", account: "ben", ...typed("ben") }));
  expect(await browserOf(site, "ben").payment(id)).toMatchObject({ status: "paid", buyer: null });
});

it("keeps the card of an owner who signs in on another device", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({ title: "The club", every: "month" });
  await site.bank.feel({ charges: "declined" });
  await site.advance(32 * day);
  await site.bank.feel({ charges: "paid" });
  const [plan] = await asha.plans();
  const manage = await asha.get(plan?.manageUrl ?? "");
  const link = payLinkIn(manage);

  const phone = await browserOf(site, null, "her-phone").get(link);
  expect(phone.text).toContain("Is this your plan? Sign in to keep your card.");
  const signIn = /href="([^"]*returnTo=[^"]*)"/u.exec(phone.html)?.[1] ?? "";
  expect(new URL(signIn).searchParams.get("returnTo")).toBe(link);
  // Eve is signed in, and it isn't hers.
  expect((await browserOf(site, "eve").get(link)).text).not.toContain("Is this your plan?");
  const signedIn = browserOf(site, "asha", "her-phone");
  expect((await signedIn.get(link)).text).not.toContain("isn't kept");
  await signedIn.payAt(link);
  expect(await asha.plans()).toMatchObject([{ renewal: "automatic" }]);
});

it("gives a plan to the account that signs in with its address and pays", async () => {
  const site = await openSite();
  const before = browserOf(site, null, "guest-b");
  await before.buy({ title: "The club", every: "month", ...typed("ben") });
  await site.bank.feel({ charges: "declined" });
  await site.advance(32 * day);
  await site.bank.feel({ charges: "paid" });
  const [plan] = await before.plans();
  const link = payLinkIn(await before.get(plan?.manageUrl ?? ""));
  const ben = browserOf(site, "ben", "his-phone");
  await ben.payAt(link);
  expect(await ben.plans()).toMatchObject([{ id: plan?.id, renewal: "automatic" }]);
  expect(await before.plans()).toEqual([]);
});

it("has a card forgotten that came for a plan which was over by then", async () => {
  const forgotten: string[] = [];
  const forget = ({ reference }: SavedMethod) => Effect.sync(() => void forgotten.push(reference));
  const site = await openSite({ bankIs: { forget } });
  const anna = browserOf(site, null, "guest-a");
  const { id, url } = await anna.start({ title: "The club", every: "month", ...typed("anna") });
  const checkout = anna.checkoutIn(await anna.agree(url)) ?? "";
  // The bank can't close the page, and she pays on it after all.
  await site.bank.feel({ closes: false });
  await anna.refund(id);
  expect(await site.staff("money.payment", { id })).toMatchObject({ standing: "cancelled" });
  expect(await site.bank.pay(checkout)).toBe(true);
  await anna.get(`${new URL(url).pathname}/back`);
  await site.advance(2 * day);
  expect(await anna.plans()).toEqual([]);
  expect(await site.bank.refunds()).toMatchObject([
    { payment: `checkout/${checkout}`, minorUnits: 1000, currency: "GBP", fails: false },
  ]);
  expect(forgotten).toEqual([`card-of-${checkout}`]);
});
