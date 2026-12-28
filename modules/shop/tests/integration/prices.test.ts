import type { Visitor } from "@repo/module/runtime";
import { expect, it } from "vitest";

import { addProduct } from "../buyer.ts";
import { openShop, pounds } from "../site.ts";

const visitor: Visitor = { session: null, guest: null, preview: null, address: null };

async function openWithJumper() {
  const shop = await openShop();
  const jumper = await addProduct(shop, { sizes: { S: [1800, 5] } });
  const variant = jumper.ids["S"] ?? "";
  const seen = async (product = jumper.id) =>
    (await shop.call("shop.products.get", { by: { id: product }, language: "en-GB" }, { visitor }))
      ?.variants;
  const change = (
    from: number | null,
    to: number | null,
    name: "price" | "recommended" = "price",
  ) =>
    shop.staff("shop.set_prices", {
      changes: [
        {
          product: jumper.id,
          variant,
          [name]: { from: from && pounds(from), to: to && pounds(to) },
        },
      ],
    });
  return { shop, jumper, variant, seen, change };
}

it("shows buyers a new price as soon as staff have saved it, beside the recommended one", async () => {
  const { seen, change } = await openWithJumper();
  await change(1800, 2100);
  await change(null, 2500, "recommended");
  expect(await seen()).toMatchObject([
    { price: pounds(2100), was: null, recommended: pounds(2500) },
  ]);
});

it("keeps the price of the colleague who was faster, and takes the same change twice", async () => {
  const { seen, change } = await openWithJumper();
  await change(1800, 2100);
  // An answer that got lost on its way makes Studio ask again.
  await change(1800, 2100);
  await expect(change(1800, 1500)).rejects.toMatchObject({ code: "condition" });
  expect(await seen()).toMatchObject([{ price: pounds(2100) }]);
});

it("keeps the old price if too many pieces have sold to save the count", async () => {
  const { shop, seen, jumper, variant } = await openWithJumper();
  const product = jumper.id;
  await expect(
    shop.staff("shop.set_prices", {
      changes: [{ product, variant, price: { from: pounds(1800), to: pounds(2100) } }],
      stock: { once: "count", changes: [{ product, variant, revision: 1, from: 6, to: 0 }] },
    }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await seen()).toMatchObject([{ price: pounds(1800) }]);
});

it("rolls back a stock count when a colleague has changed the price", async () => {
  const { shop, jumper, variant } = await openWithJumper();
  const product = jumper.id;
  await expect(
    shop.staff("shop.set_prices", {
      changes: [{ product, variant, price: { from: pounds(1500), to: pounds(2100) } }],
      stock: { once: "count", changes: [{ product, variant, revision: 1, from: 5, to: 2 }] },
    }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await shop.staff("stock.of", { products: [product] })).toMatchObject([
    { onShelf: 5, revision: 1 },
  ]);
});

it("sells nothing without a price", async () => {
  const { shop, seen, change } = await openWithJumper();
  await expect(change(1800, null)).rejects.toMatchObject({ code: "invalid" });
  expect(await seen()).toMatchObject([{ price: pounds(1800) }]);
  await expect(
    shop.publishProduct({}, { title: "Scarf", variants: [{ id: "one", options: [] }] }),
  ).rejects.toMatchObject({ code: "invalid", problems: [{ path: "variants.1.price" }] });
});
