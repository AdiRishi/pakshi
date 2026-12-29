import { money } from "pakshi";
import { expect, it } from "vitest";

import { openOrder } from "../../src/blocks/order-queries";
import { site } from "../../src/site";
import { local } from "../local";

it("opens a paid order on another device with the private link but not the order ID", async () => {
  const {
    variantIds: [scarf],
  } = await local.shop.addProduct({
    title: "Scarf",
    variants: [{ price: money(20, "GBP"), stock: 1 }],
  });
  expect.assert(scarf);
  await local.shop.addDelivery({ name: "Post", price: money(3, "GBP") });
  const buyer = await local.visitor();
  const { url } = await buyer.run(async () => {
    await site.shop.cart.add(scarf);
    return site.shop.checkout.start();
  });
  expect(new URL(url, "https://shop.example").pathname).toBe("/checkout");
  const { returnedTo } = await local.pay(url);
  const receipt = new URL(returnedTo, "https://shop.example");
  expect(receipt.pathname).toBe("/order");
  const link = receipt.searchParams.get("order");
  expect.assert(link);
  const phone = await local.visitor();
  const order = await phone.run(() => openOrder({ order: link }));
  expect.assert(order);
  expect(order).toMatchObject({ status: "paid", total: { text: "£23.00" } });
  expect(await phone.run(() => openOrder({ order: order.id }))).toBeNull();
});
