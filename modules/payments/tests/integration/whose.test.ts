import { accounts } from "@repo/accounts/contract";
import { tell } from "@repo/module/runtime";
import { expect, it } from "vitest";

import { browserOf, business, createRecord } from "../people.ts";
import { day, openSite, type Sale } from "../site.ts";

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
    accountId: null,
    buyer: { name: null, email: "child@home.example" },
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
  await signIn("ben", "guest-a");
  await signIn("asha", null);
  expect(await browserOf(site, "ben", "guest-a").payment(id)).toBeNull();
  const asha = browserOf(site, "asha");
  expect(await asha.payment(id)).toMatchObject({ status: "paid", accountId: "asha" });
  expect(await asha.payment(other.id)).toBeNull();
  await asha.refund(id);
});
