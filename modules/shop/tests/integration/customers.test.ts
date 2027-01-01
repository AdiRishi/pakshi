import { accounts } from "@repo/accounts/contract";
import { tell } from "@repo/module/runtime";
import { assert, expect, it } from "vitest";

import { tidy } from "../../src/tidy.ts";
import { businessCheckout, employer } from "../business.ts";
import { addDeliveries, addProduct, browserOf, startedOrder } from "../buyer.ts";
import { day, openShop, pounds, type Shop } from "../site.ts";

const post = { delivery: "post" };

async function copyOf(shop: Shop, account: string) {
  const parts = await shop.during(
    tell(accounts, "copied", { account, addresses: [`${account}@home.example`] }),
  );
  return parts.find(({ data }) => data["shop"])?.data["shop"];
}

it("copies the billing details and recipient of each guest order, including unfinished checkouts", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const { ids } = await addProduct(shop, { sizes: { S: [1000, 2] } });
  const variant = ids["S"] ?? "";
  const id = await (await businessCheckout(shop, variant, "post")).pay();
  const draft = await businessCheckout(shop, variant, "post");
  const trader = { ...employer, name: "Asha Verma" };
  await draft.place(trader);

  expect(await copyOf(shop, "asha")).toMatchObject({
    orders: [
      { id, billing: employer, recipient: "Sam Green" },
      { status: "started", billing: trader, recipient: "Sam Green" },
    ],
  });
});

it("leaves billing and recipient out of a gift buyer's copy when the contact email belongs to someone else", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const { ids } = await addProduct(shop, { sizes: { S: [1000, 1] } });
  const ravi = browserOf(shop, "phone", "ravi");
  const checkout = await businessCheckout(shop, ids["S"] ?? "", "post", ravi);
  const id = await checkout.pay();
  const copy = await copyOf(shop, "ravi");
  expect(copy).toMatchObject({ orders: [{ id }] });
  expect(JSON.stringify(copy)).not.toMatch(/Sam Green|Lagoon|Royal Road|20456789|C07012345/u);
  expect(await copyOf(shop, "asha")).toMatchObject({ orders: [] });
});

it("erases business billing from Shop but keeps the issued invoice and credit note", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const { ids } = await addProduct(shop, { sizes: { S: [1000, 2] } });
  const variant = ids["S"] ?? "";
  const { buyer, pay } = await businessCheckout(shop, variant, "post");
  const id = await pay();
  await expect(shop.erase("asha")).rejects.toMatchObject({ code: "in_use" });
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  const order = await buyer.order(id);
  assert.isOk(order);
  expect(order.documents).toMatchObject([{ number: "INV-0001" }, { number: "CN-0001" }]);
  const draft = await businessCheckout(shop, variant, "post");
  await draft.place(employer);
  await shop.erase("asha");

  expect(await draft.open("MU")).toBeNull();
  expect(await buyer.openOrder(order.url)).toBeNull();
  const issued = await shop.staff("invoices.about", { source: "shop", sourceId: id });
  const documents = await Promise.all(
    issued.map(async ({ id }) => (await shop.staff("invoices.get", { id })).document),
  );
  expect(documents).toMatchObject([
    { kind: "invoice", buyer: employer },
    { kind: "credit_note", buyer: employer },
  ]);
  expect(await shop.rows("SELECT billing FROM shop_order_sales")).toEqual([{ billing: null }]);
});

it("knows a guest by their address, and whoever is signed in by their account", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const { ids } = await addProduct(shop, { sizes: { S: [1000, 9] } });
  const buy = async (browser: ReturnType<typeof browserOf>, email: string) => {
    await browser.add(ids["S"] ?? "");
    return browser.buy({ ...post, email });
  };
  const first = await buy(browserOf(shop, "phone"), "asha@home.example");
  await buy(browserOf(shop, "laptop"), "Asha@home.example");
  // They buy a present, and type the address of whoever gets it.
  const present = await buy(browserOf(shop, "other", "ravi"), "asha@home.example");
  await shop.staff("orders.cancel", { id: first });
  await shop.settle();

  const people = ["asha", "ravi", "nobody"];
  expect(await shop.staff("orders.of_people", { people })).toEqual([
    { person: "asha", orders: 1, last: expect.any(Number) },
    { person: "ravi", orders: 1, last: expect.any(Number) },
  ]);
  const ofRavi = { search: null, show: "all", where: { person: "ravi" }, limit: 10, cursor: null };
  expect((await shop.staff("orders.list", { ...ofRavi, show: "all" })).items).toMatchObject([
    { id: present },
  ]);
  // Whoever typed the address of somebody else shows them nothing on the website.
  expect(await browserOf(shop, "tablet", "asha").orders()).toEqual([]);
});

it("keeps an order without its buyer once they are erased, and not while it is on its way", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const { ids } = await addProduct(shop, { sizes: { S: [1000, 9] } });
  const asha = browserOf(shop, "asha");
  await asha.add(ids["S"] ?? "", 1, "For Asha's daughter");
  const id = await asha.buy(post);
  const before = await shop.staff("orders.get", { order: id });
  const find = async (search: string) =>
    (await shop.staff("orders.list", { show: "all", search, cursor: null })).items;
  expect(await find("verma")).toMatchObject([{ id }]);
  const phone = browserOf(shop, "phone");
  await phone.add(ids["S"] ?? "", 1, "Engrave for Asha");
  await phone.goToPay(post);
  await startedOrder(shop);
  await expect(shop.erase("asha")).rejects.toMatchObject({ code: "in_use" });

  await shop.staff("orders.send", { id, tracking: null });
  await shop.settle();
  await shop.erase("asha");
  expect((await phone.cart()).lines).toEqual([]);
  assert.isNotNull(before.number);
  expect(await find("verma")).toEqual([]);
  expect(await find("asha@home.example")).toEqual([]);
  expect(await find(before.number)).toMatchObject([{ id }]);
  const after = await shop.staff("orders.get", { order: before.number });
  expect(after).toMatchObject({
    id,
    total: pounds(1395),
    paid: pounds(1395),
    address: null,
    phone: null,
    personId: null,
  });
  expect(await shop.staff("taxes.of_order", { order: id })).toMatchObject({
    seller: { place: { line1: "12 Weaver Lane", city: "Kendal" } },
  });
  const left = await shop.rows("SELECT * FROM shop_orders");
  const lines = await shop.rows("SELECT * FROM shop_order_lines");
  const terms = await shop.rows("SELECT term FROM shop_order_terms");
  const parcels = await shop.rows("SELECT * FROM shop_parcels");
  expect(JSON.stringify([after, left, lines, terms, parcels])).not.toMatch(
    /asha|verma|leeds|mill/iu,
  );

  // The bank could still take money for the one that they didn't pay.
  await shop.advance(2 * day);
  await shop.during(tidy());
  const payments = await shop.staff("money.payments", { show: "all", search: null, cursor: null });
  expect(payments.items).toMatchObject([{ id: before.payment, standing: "paid" }]);
});

it("redacts a restored order awaiting dispatch and tells staff which one to check", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const { ids } = await addProduct(shop, { sizes: { S: [1000, 9] } });
  const asha = browserOf(shop, "asha");
  await asha.add(ids["S"] ?? "");
  const id = await asha.buy(post);
  await shop.erase("asha", true);
  const order = await shop.staff("orders.get", { order: id });
  expect(order).toMatchObject({ address: null, phone: null });
  expect(await shop.attention()).toContainEqual({
    title: `The buyer of order ${order.number} was erased`,
    count: null,
  });
});
