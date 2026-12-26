import { shopCollections } from "@repo/definition";
import { expect, it } from "vitest";

import {
  listing,
  openAsColleague,
  openAsOwner,
  openSite,
  setPrices,
  siteOf,
} from "../support/studio.ts";

const shop = { deliverTo: ["GB"], fields: {} };
const site = siteOf({
  payments: { currencies: { GBP: "stripe" } },
  shop,
  collections: shopCollections(shop),
  roles: { reader: { label: "Reader", can: ["products.read"] } },
});

it("finds products by what is left of one of their sizes, for whoever counts the stock", async () => {
  await openSite(site);
  const olga = await openAsOwner("Olga");
  const collection = "shop/products";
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
      from: 0,
      to,
    }));
    if (changes.length) await olga.call("shop.change_stock", { once: id, changes });
  };
  await add("jumper", { S: 1800, M: 2100 }, [0, 9]);
  await add("scarf", { one: 900 }, [2]);
  await add("mug", { one: 700 }, []);
  await add("draft", { one: 500 });

  const asked = { ...listing, collection, language: "en", show: "all" } as const;
  const find = async (wanted: "sold_out" | "uncounted" | { atMost: number }) => {
    const { items } = await olga.call("content.list", {
      ...asked,
      where: { "shop.stock": wanted },
    });
    return items.map(({ id }) => id).toSorted();
  };
  expect(await find("sold_out")).toEqual(["jumper"]);
  expect(await find({ atMost: 2 })).toEqual(["jumper", "scarf"]);
  expect(await find("uncounted")).toEqual(["mug"]);

  const pounds = (amount: number) => ({ $money: [amount, "GBP"] });
  expect(await olga.call("shop.price_list", { products: ["draft", "jumper"] })).toEqual([
    { product: "jumper", from: pounds(1800), to: pounds(2100) },
    { product: "draft", from: pounds(500), to: pounds(500) },
  ]);

  const rita = await openAsColleague(olga, "Rita", "reader");
  await expect(
    rita.call("content.list", { ...asked, where: { "shop.stock": "sold_out" } }),
  ).rejects.toMatchObject({ code: "not_allowed" });
});
