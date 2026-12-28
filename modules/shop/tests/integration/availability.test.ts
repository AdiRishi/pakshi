import { wireMoney } from "@repo/definition/wire";
import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, browserOf, day } from "../buyer.ts";
import { openShop, type Shop } from "../site.ts";

const availability = async (shop: Shop, product: string) =>
  (await shop.staff("catalogue.availability", { products: [product] })).variants;

/** Whether a buyer sees the only variant as something to buy. */
async function seenBy(shop: Shop, id: string) {
  const { visitor } = browserOf(shop, "ben");
  const product = await shop.call("shop.products.get", { by: { id }, language: null }, { visitor });
  return product?.variants[0]?.inStock;
}

async function single(units: number) {
  const shop = await openShop();
  await addDeliveries(shop);
  const { id, ids } = await addProduct(shop, { sizes: { M: [2950, units] } });
  const variant = ids["M"];
  assert.isDefined(variant);
  return { shop, id, variant };
}

it("says that nobody has counted a published product, then that it can be bought", async () => {
  const shop = await openShop();
  const variant = "sweatshirt-m";
  const { id } = await shop.publishProduct(
    {},
    {
      title: "Sweatshirt",
      variants: [{ id: variant, options: [], price: wireMoney(2950, "GBP") }],
    },
  );
  expect(await availability(shop, id)).toEqual([
    {
      product: id,
      variant,
      options: {},
      isPublished: true,
      pricedIn: ["default"],
      stock: { state: "uncounted", item: variant, name: "Sweatshirt", units: 1 },
      buyableIn: [],
    },
  ]);
  expect(await seenBy(shop, id)).toBe(false);
  const count = (revision: number, from: number, to: number) =>
    shop.staff("stock.count", {
      once: crypto.randomUUID(),
      changes: [{ product: id, variant, revision, from, to }],
    });
  await count(0, 0, 0);
  expect(await availability(shop, id)).toMatchObject([{ stock: { state: "sold_out" } }]);
  await count(1, 0, 6);
  expect(await availability(shop, id)).toMatchObject([
    { stock: { state: "available" }, buyableIn: ["default"] },
  ]);
  expect(await seenBy(shop, id)).toBe(true);
});

it("tells a piece in somebody's checkout from one that is sold and not sent", async () => {
  const { shop, id, variant } = await single(1);
  const asha = browserOf(shop, "asha");
  await asha.add(variant);
  await asha.checkout();
  expect(await availability(shop, id)).toMatchObject([{ stock: { state: "held" }, buyableIn: [] }]);
  expect(await seenBy(shop, id)).toBe(false);
  await asha.buy({ delivery: "post" });
  expect(await availability(shop, id)).toMatchObject([{ stock: { state: "promised" } }]);
  expect(await seenBy(shop, id)).toBe(false);
});

it("names the overdue delivery that stops advance orders", async () => {
  const { shop, id, variant } = await single(0);
  await shop.staff("stock.expect", {
    id: "kiln",
    variant,
    units: 4,
    day: new Date(shop.now() + day).toISOString().slice(0, 10),
    sells: true,
  });
  expect(await availability(shop, id)).toMatchObject([{ stock: { state: "available" } }]);
  expect(await seenBy(shop, id)).toBe(true);
  await shop.advance(3 * day);
  expect(await availability(shop, id)).toMatchObject([{ stock: { state: "late" } }]);
  expect(await seenBy(shop, id)).toBe(false);
});

it("names the component that a kit is short of", async () => {
  const shop = await openShop();
  const { id, ids } = await addProduct(shop, {
    sizes: { Shirt: [2000, 4], Sock: [300, 1], Kit: [2400, 0] },
  });
  const { Shirt: shirt, Sock: sock, Kit: kit } = ids;
  assert.isDefined(shirt);
  assert.isDefined(sock);
  assert.isDefined(kit);
  await shop.staff("stock.set_components", {
    variant: kit,
    revision: 0,
    components: [
      { item: shirt, units: 1 },
      { item: sock, units: 2 },
    ],
  });
  const found = await availability(shop, id);
  expect(found.find((one) => one.variant === kit)?.stock).toMatchObject({
    state: "sold_out",
    item: sock,
    units: 2,
  });
});

it("keeps the markets without a price apart from the stock", async () => {
  const { shop, id, variant } = await single(3);
  await shop.staff("pricing.save_market", {
    id: "ie",
    name: "Ireland",
    currency: "EUR",
    countries: ["IE"],
    revision: 0,
  });
  expect(await availability(shop, id)).toMatchObject([
    { pricedIn: ["default"], buyableIn: ["default"], stock: { state: "available" } },
  ]);
  await shop.staff("pricing.set_prices", {
    market: "ie",
    changes: [{ product: id, variant, price: { from: null, to: wireMoney(3400, "EUR") } }],
  });
  expect(await availability(shop, id)).toMatchObject([{ buyableIn: ["default", "ie"] }]);
});
