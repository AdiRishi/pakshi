import { money } from "pakshi";
import { expect, it } from "vitest";

import { add, catalogue, product } from "../../src/pages";
import { site } from "../../src/site";
import { local } from "../local";

it("lists the new starting price and adds the chosen size at its own price", async () => {
  const {
    variantIds: [small, large],
  } = await local.shop.addProduct({
    title: "Breakfast",
    variants: [
      { options: { Size: "100 g" }, price: money(6, "GBP"), stock: 4 },
      { options: { Size: "250 g" }, price: money(12, "GBP"), stock: 1 },
    ],
  });
  expect.assert(small && large);
  const buyer = await local.visitor();
  await local.shop.setPrice(small, money(6.5, "GBP"));
  expect((await buyer.run(() => catalogue())).teas).toContainEqual({
    slug: "breakfast",
    title: "Breakfast",
    price: "£6.50",
  });
  expect(await buyer.run(() => add({ variantId: large }))).toMatchObject({ go: "/cart" });
  expect(await buyer.run(() => site.shop.cart.get())).toMatchObject({
    lines: [{ options: { Size: "250 g" }, total: { text: "£12.00" } }],
  });
});

it("keeps the sold out size visible beside the available size", async () => {
  await local.shop.addProduct({
    title: "Earl Grey",
    variants: [
      { options: { Size: "100 g" }, price: money(7, "GBP"), stock: 3 },
      { options: { Size: "250 g" }, price: money(14, "GBP"), stock: 0 },
    ],
  });
  const buyer = await local.visitor();
  const tea = await buyer.run(() => product({ slug: "earl-grey" }));
  expect(tea).toMatchObject({
    variants: [
      { options: { Size: "100 g" }, inStock: true },
      { options: { Size: "250 g" }, inStock: false },
    ],
  });
});
