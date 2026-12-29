import { money } from "pakshi";
import { expect, it } from "vitest";

import { add, catalogue } from "../../src/catalogue";
import { site } from "../../src/site";
import { local } from "../local";

it("lists the lowest price and adds the chosen size at its own price", async () => {
  const {
    variantIds: [long],
  } = await local.shop.addProduct({
    title: "Wool scarf",
    variants: [
      { options: { Size: "Long" }, price: money(26, "GBP"), stock: 1 },
      { options: { Size: "Short" }, price: money(18, "GBP"), stock: 2 },
    ],
  });
  expect.assert(long);
  const buyer = await local.visitor();
  expect(await buyer.run(() => catalogue())).toMatchObject([
    { title: "Wool scarf", price: "£18.00" },
  ]);
  expect(await buyer.run(() => add({ variantId: long }))).toMatchObject({ go: "/cart" });
  expect(await buyer.run(() => site.shop.cart.get())).toMatchObject({
    lines: [{ options: { Size: "Long" }, total: { text: "£26.00" } }],
  });
});
