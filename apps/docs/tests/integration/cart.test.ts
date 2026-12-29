import { money } from "pakshi";
import { expect, it } from "vitest";

import { checkout } from "../../src/cart";
import { add } from "../../src/pages";
import { site } from "../../src/site";
import { local } from "../local";

it("charges postage once and shows both parcels on the buyer's order page", async () => {
  const {
    variantIds: [breakfast],
  } = await local.shop.addProduct({
    title: "Breakfast",
    variants: [{ options: { Size: "250 g" }, price: money(12, "GBP"), stock: 1 }],
  });
  const {
    variantIds: [earlGrey],
  } = await local.shop.addProduct({
    title: "Earl Grey",
    variants: [{ options: { Size: "100 g" }, price: money(7, "GBP"), stock: 3 }],
  });
  expect.assert(breakfast && earlGrey);
  await local.shop.addDelivery({ name: "Post", price: money(4, "GBP") });
  const buyer = await local.visitor();
  const result = await buyer.run(async () => {
    await add({ variantId: breakfast });
    await add({ variantId: earlGrey });
    return checkout();
  });
  expect.assert(result.ok && result.go);
  const { returnedTo } = await local.pay(result.go);
  const [order] = await buyer.run(() => site.system.shop.orders.all());
  expect.assert(order);
  expect(order).toMatchObject({ status: "paid", total: { text: "£23.00" } });

  await local.shop.send(order.id, { items: { [breakfast]: 1 }, tracking: "TEA001" });
  await local.shop.send(order.id, { items: { [earlGrey]: 1 }, tracking: "TEA002" });
  const page = await buyer.fetch(returnedTo);
  const receipt = await page.text();
  expect(receipt).toContain("TEA001");
  expect(receipt).toContain("TEA002");
});
