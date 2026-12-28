import { wireMoney } from "@repo/definition/wire";
import { expect, it } from "vitest";

import { addProduct, browserOf } from "../buyer.ts";
import { openShop, pounds } from "../site.ts";

const euro = (minor: number) => wireMoney(minor, "EUR");
const ireland = { id: "ie", name: "Ireland", currency: "EUR", countries: ["IE"], revision: 0 };

it("only offers variants priced in the selected market, before counting and paging", async () => {
  const shop = await openShop();
  const { id, ids } = await addProduct(shop, { sizes: { S: [1800, 5], M: [1900, 5] } });
  await addProduct(shop, { title: "Coat", sizes: { M: [9000, 1] } });
  const variant = ids["S"] ?? "";
  await shop.staff("pricing.save_market", ireland);
  const changes = [{ product: id, variant, price: { from: null, to: euro(2300) } }];
  await shop.staff("pricing.set_prices", { market: "ie", changes });
  const buyer = browserOf(shop, "asha");
  const { visitor } = buyer;
  expect((await buyer.add(variant)).total).toEqual(pounds(1800));
  const choose = (market: string) =>
    shop.call("shop.cart.market", { market, language: null }, { visitor });
  await expect(choose("missing")).rejects.toMatchObject({ code: "not_found" });
  expect((await choose("ie")).total).toEqual(euro(2300));
  const list = (options = {}) =>
    shop.call(
      "shop.products.list",
      {
        language: null,
        search: null,
        category: null,
        options,
        limit: 1,
        cursor: null,
        total: true,
      },
      { visitor },
    );
  expect(await list()).toMatchObject({
    total: 1,
    nextCursor: null,
    items: [{ id, variants: [{ id: variant, price: euro(2300) }] }],
  });
  expect(await list({ Size: "M" })).toMatchObject({ total: 0, items: [] });
  await expect(buyer.add(ids["M"] ?? "")).rejects.toMatchObject({ code: "not_found" });
  expect((await browserOf(shop, "ben").add(variant)).total).toEqual(pounds(1800));
});

it("checks the market destination and keeps euro sales out of sterling reports", async () => {
  const shop = await openShop({ currencies: ["GBP", "EUR"], deliverTo: ["GB"] });
  const { id, ids } = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const variant = ids["S"] ?? "";
  const saved = await shop.staff("pricing.save_market", ireland);
  await expect(
    shop.staff("pricing.save_market", { ...ireland, name: "Old" }),
  ).rejects.toMatchObject({ code: "condition" });
  const buyer = browserOf(shop, "asha");
  const { visitor } = buyer;
  expect(await shop.call("pricing.markets", {}, { visitor })).toContainEqual(saved);
  await shop.staff("pricing.set_prices", {
    market: "ie",
    changes: [{ product: id, variant, price: { from: null, to: euro(2300) } }],
  });
  await shop.staff("shop.save_delivery", {
    market: "ie",
    id: "local",
    name: { "en-GB": "Dublin" },
    help: {},
    goesTo: ["IE"],
    notTo: [],
    collects: false,
    price: { by: "order", price: euro(500) },
    notFor: [],
    freeFrom: null,
  });
  await shop.call("shop.cart.market", { market: "ie", language: null }, { visitor });
  await buyer.add(variant);
  const url = await buyer.checkout();
  const page = await buyer.get(url);
  expect((await buyer.fill(url, page, { country: "GB", delivery: "local" })).location).toBeNull();
  const order = await buyer.buy({
    country: "IE",
    city: "Dublin",
    postcode: "D02 X285",
    delivery: "local",
  });
  expect(await buyer.order(order)).toMatchObject({ total: euro(2800) });
  const range = { from: 0, until: shop.now() + 1 };
  expect(await shop.staff("shop.sales", range)).toMatchObject({
    orders: 0,
    total: pounds(0),
    things: [],
  });
  expect(await shop.staff("shop.sales", { ...range, currency: "EUR" })).toMatchObject({
    orders: 1,
    total: euro(2800),
    delivery: euro(500),
    things: [{ total: euro(2300) }],
  });
});
