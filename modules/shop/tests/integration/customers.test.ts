import { expect, it } from "vitest";

import { tidy } from "../../src/tidy.ts";
import { addDeliveries, addProduct, browserOf } from "../buyer.ts";
import { day, openShop } from "../site.ts";

const post = { delivery: "post" };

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
  // They begin another one on their phone, without signing in, and their card is declined.
  const phone = browserOf(shop, "phone");
  await phone.add(ids["S"] ?? "", 1, "Engrave for Asha");
  await phone.goToPay(post);
  expect(await shop.rows("SELECT id FROM shop_orders")).toHaveLength(2);
  await expect(shop.erase("asha")).rejects.toMatchObject({ code: "in_use" });

  await shop.staff("orders.send", { id, tracking: null });
  await shop.settle();
  await shop.erase("asha");
  expect((await phone.cart()).lines).toEqual([]);
  const after = await shop.staff("orders.get", { order: before.number ?? "" });
  expect(after).toMatchObject({ id, total: before.total, address: null, phone: null });
  expect(await shop.staff("taxes.of_order", { order: id })).toMatchObject({
    seller: { place: { line1: "12 Weaver Lane", city: "Kendal" } },
  });
  const left = await shop.rows("SELECT * FROM shop_orders");
  const lines = await shop.rows("SELECT * FROM shop_order_lines");
  const terms = await shop.rows("SELECT term FROM shop_order_terms");
  expect(JSON.stringify([after, left, lines, terms])).not.toMatch(/asha|verma|leeds|mill/iu);
  expect(terms).toEqual([{ term: before.number }]);

  // The bank could still take money for the one that they didn't pay.
  await shop.advance(2 * day);
  await shop.during(tidy());
  expect(await shop.rows("SELECT state FROM payments")).toEqual([{ state: "paid" }]);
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
