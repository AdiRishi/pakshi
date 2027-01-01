import { shopCollections } from "@repo/definition";
import { expect, it } from "vitest";

import {
  activateRelease,
  advanceTo,
  listing,
  openAsColleague,
  openAsOwner,
  openSite,
  readEmails,
  settle,
  setPrices,
  siteOf,
} from "../support/studio.ts";
import { openDeployer } from "./deployer.ts";

const shop = { deliverTo: ["GB"], fields: {} };
const site = siteOf({
  payments: { currencies: { GBP: "stripe" } },
  shop,
  collections: shopCollections(shop),
  roles: { reader: { label: "Reader", can: ["products.read"] } },
});

it("keeps the stock count when a site rolls back its first shop and reopens it", async () => {
  const original = await openSite(siteOf({}));
  const owner = await openAsOwner();
  const store = await openSite(site);
  await owner.call("stock.count", {
    once: "opening",
    changes: [{ product: "scarf", variant: "wool", revision: 0, from: 0, to: 6 }],
  });

  await activateRelease(original);
  const { get } = await openDeployer();
  expect(await (await get("/deploy/status")).json()).toMatchObject({ live: original });
  await activateRelease(store);

  expect(await owner.call("stock.of", { products: ["scarf"] })).toMatchObject([
    { variant: "wool", onShelf: 6 },
  ]);
});

it("puts a product into a category at once, unless something else in it waits", async () => {
  await openSite(site);
  const olga = await openAsOwner("Olga");
  const save = async (collection: string, id: string, title: string, known: string | null) => {
    const variants = [{ id: `${id}-one`, options: [] }];
    const isProduct = collection === "shop/products";
    const { revision } = await olga.call("content.save_draft", {
      collection,
      id,
      revision: known,
      language: "en",
      values: { title, ...(isProduct && { variants }) },
      seo: null,
    });
    if (isProduct && known === null) await setPrices(olga, id, { [`${id}-one`]: 900 });
    return revision;
  };
  const publish = async (collection: string, id: string) => {
    const revision = await save(collection, id, id, null);
    return olga.call("content.publish", { collection, id, languages: ["en"], revision });
  };
  await publish("shop/categories", "knits");
  await publish("shop/products", "scarf");
  const { revision: known } = await publish("shop/products", "hat");
  await save("shop/products", "hat", "A better hat", known);

  const put = async (id: string, isIn: boolean) => {
    const what = { field: "categoryIds", target: "knits", isIn };
    const { state } = await olga.call("content.open", { collection: "shop/products", id });
    const { changed } = await olga.call("content.put_into", {
      revision: state?.revision ?? "",
      collection: "shop/products",
      id,
      ...what,
    });
    return changed;
  };
  const count = async () => {
    await settle();
    return olga.call("shop.category_counts", { categories: ["knits"] });
  };
  expect(await put("scarf", true)).toEqual([]);
  expect(await put("hat", true)).toEqual(["en"]);
  expect(await count()).toEqual([{ category: "knits", products: 1, buyable: 0 }]);
  const blocked = async () => {
    const { items } = await olga.call("content.list", {
      ...listing,
      collection: "shop/products",
      language: "en",
      show: "all",
      where: { "shop.availability": { is: "blocked", category: "knits" } },
    });
    return items.map(({ id }) => id);
  };
  expect(await blocked()).toEqual(["scarf"]);
  await olga.call("stock.count", {
    once: "scarves",
    changes: [{ product: "scarf", variant: "scarf-one", revision: 0, from: 0, to: 3 }],
  });
  expect(await count()).toEqual([{ category: "knits", products: 1, buyable: 1 }]);
  expect(await blocked()).toEqual([]);
  await put("scarf", false);
  expect(await count()).toEqual([{ category: "knits", products: 0, buyable: 0 }]);
});

const asked = { ...listing, collection: "shop/products", language: "en", show: "all" } as const;

async function openProducts() {
  const { collection } = asked;
  await openSite(site);
  const olga = await openAsOwner("Olga");
  const add = async (id: string, prices: Readonly<Record<string, number>>, left?: number[]) => {
    const variants = Object.keys(prices).map((size) => ({
      id: `${id}-${size}`,
      options: [{ name: "Size", value: size }],
    }));
    const { revision } = await olga.call("content.save_draft", {
      collection,
      id,
      revision: null,
      language: "en",
      values: { title: id, variants },
      seo: null,
    });
    await setPrices(
      olga,
      id,
      Object.fromEntries(Object.entries(prices).map(([size, amount]) => [`${id}-${size}`, amount])),
    );
    if (!left) return;
    await olga.call("content.publish", { collection, id, languages: ["en"], revision });
    const changes = left.map((to, at) => ({
      product: id,
      variant: variants[at]?.id ?? "",
      revision: 0,
      from: 0,
      to,
    }));
    if (changes.length) await olga.call("stock.count", { once: id, changes });
  };
  await add("jumper", { S: 1800, M: 2100, L: 2100 }, [0, 9, 4]);
  await add("scarf", { one: 900 }, [2]);
  await add("mug", { one: 700 }, []);
  await add("draft", { one: 500 });

  return olga;
}

it("finds published products with a sold out, low or uncounted size", async () => {
  const olga = await openProducts();
  const find = async (wanted: "sold_out" | "low" | "uncounted") => {
    const { items } = await olga.call("content.list", {
      ...asked,
      where: { "shop.stock": wanted },
    });
    return items.map(({ id }) => id).toSorted();
  };
  expect(await find("sold_out")).toEqual(["jumper"]);
  expect(await find("low")).toEqual(["jumper", "scarf"]);
  expect(await find("uncounted")).toEqual(["mug"]);

  await olga.call("stock.set_warnings", {
    usual: 2,
    changes: [{ variant: "jumper-M", lowAt: 10 }],
  });
  expect(await find("low")).toEqual(["jumper"]);
});

it("shows regular prices for published and draft variants during a sale", async () => {
  const olga = await openProducts();
  const pounds = (amount: number) => ({ $money: [amount, "GBP"] as const });
  await olga.call("pricing.save_list", {
    id: "clearance",
    name: "Clearance",
    market: "default",
    revision: 0,
    group: null,
    from: null,
    until: null,
    prices: [
      { variant: "jumper-S", price: pounds(1500) },
      { variant: "draft-one", price: pounds(400) },
    ],
  });
  const prices = await olga.call("shop.price_list", { products: ["draft", "jumper"] });
  expect(prices).toHaveLength(2);
  expect(prices.find(({ product }) => product === "jumper")).toMatchObject({
    from: pounds(1800),
    to: pounds(2100),
    variants: [
      { variant: "jumper-S", price: pounds(1800) },
      { variant: "jumper-M", price: pounds(2100) },
      { variant: "jumper-L", price: pounds(2100) },
    ],
  });
  expect(prices.find(({ product }) => product === "draft")).toMatchObject({
    from: pounds(500),
    to: pounds(500),
    variants: [{ variant: "draft-one", price: pounds(500) }],
  });
});

it("lets product readers check availability but keeps stock filters for staff who count stock", async () => {
  const olga = await openProducts();
  const rita = await openAsColleague(olga, "Rita", "reader");
  await expect(
    rita.call("content.list", { ...asked, where: { "shop.stock": "sold_out" } }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  const { items } = await rita.call("content.list", {
    ...asked,
    where: { "shop.availability": { is: "buyable" } },
  });
  expect(items.map(({ id }) => id).toSorted()).toEqual(["jumper", "scarf"]);
});

it("requires a price and stock on the same size in the buyer's market", async () => {
  const olga = await openProducts();
  const rita = await openAsColleague(olga, "Rita", "reader");
  const forBuyers = async (wanted: { is: "buyable" | "blocked" | "unpriced"; market?: string }) => {
    const { items } = await rita.call("content.list", {
      ...asked,
      where: { "shop.availability": wanted },
    });
    return items.map(({ id }) => id).toSorted();
  };

  await olga.call("pricing.save_market", {
    id: "ie",
    name: "Ireland",
    currency: "EUR",
    countries: ["IE"],
    revision: 0,
  });
  await olga.call("pricing.set_prices", {
    market: "ie",
    changes: [
      {
        product: "jumper",
        variant: "jumper-S",
        price: { from: null, to: { $money: [2000, "EUR"] } },
      },
      {
        product: "scarf",
        variant: "scarf-one",
        price: { from: null, to: { $money: [1100, "EUR"] } },
      },
    ],
  });
  expect(await forBuyers({ is: "buyable" })).toEqual(["jumper", "scarf"]);
  expect(await forBuyers({ is: "blocked" })).toEqual(["mug"]);
  expect(await forBuyers({ is: "buyable", market: "ie" })).toEqual(["scarf"]);
  expect(await forBuyers({ is: "blocked", market: "ie" })).toEqual(["jumper", "mug"]);
  expect(await forBuyers({ is: "unpriced", market: "ie" })).toEqual(["jumper", "mug"]);
  await olga.call("pricing.set_prices", {
    market: "ie",
    changes: [
      {
        product: "jumper",
        variant: "jumper-M",
        price: { from: null, to: { $money: [2300, "EUR"] } },
      },
    ],
  });
  expect(await forBuyers({ is: "buyable", market: "ie" })).toEqual(["jumper", "scarf"]);
  expect(await forBuyers({ is: "blocked", market: "ie" })).toEqual(["mug"]);
  expect(await forBuyers({ is: "unpriced", market: "ie" })).toEqual(["jumper", "mug"]);
  expect(await forBuyers({ is: "unpriced", market: "default" })).toEqual([]);
});

it("sends the nightly stock email only to staff who can see stock", async () => {
  await openSite(site);
  const owner = await openAsOwner("Olga");
  const reader = await openAsColleague(owner, "Rita", "reader");
  const product = { collection: "shop/products", id: "scarf" };
  const variants = [{ id: "wool", options: [] }];
  const { revision } = await owner.call("content.save_draft", {
    ...product,
    revision: null,
    language: "en",
    values: { title: "Wool scarf", variants },
    seo: null,
  });
  await setPrices(owner, product.id, { wool: 900 });
  await owner.call("content.publish", { ...product, languages: ["en"], revision });
  await owner.call("stock.count", {
    once: "shelf",
    changes: [{ product: product.id, variant: "wool", revision: 0, from: 0, to: 6 }],
  });
  const settings = { usual: 7, changes: [] };
  await expect(reader.call("stock.set_warnings", settings)).rejects.toMatchObject({
    code: "not_allowed",
  });
  await expect(owner.call("stock.set_warnings", { usual: 0, changes: [] })).rejects.toMatchObject({
    code: "invalid",
  });
  await owner.call("stock.set_warnings", settings);
  await settle();
  await advanceTo(Date.now() + 2 * 86_400_000);
  const warnings = (await readEmails()).filter(({ text }) => text.includes("Wool scarf"));
  expect(warnings).toMatchObject([
    { to: "olga@site.example", text: expect.stringContaining("/studio/inventory") },
  ]);
});
