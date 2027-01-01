import { money } from "pakshi";
import { expect, it } from "vitest";

import { requestReturn } from "../../src/returns";
import { site } from "../../src/site";
import { local } from "../local";

it("offers the cups without the final-sale sample and submits the agreed postage once", async () => {
  const {
    variantIds: [cup, sample],
  } = await local.shop.addProduct({
    title: "Ceramic cup",
    variants: [
      { options: { Colour: "Blue" }, price: money(28, "GBP"), stock: 3 },
      { options: { Colour: "White" }, price: money(12, "GBP"), stock: 1, sku: "SAMPLE" },
    ],
  });
  expect.assert(cup && sample);
  await local.shop.addDelivery({ name: "Post", price: money(0, "GBP") });
  const buyer = await local.visitor();
  const { url } = await buyer.run(async () => {
    await site.shop.cart.add(cup, 2);
    await site.shop.cart.add(sample);
    return site.shop.checkout.start();
  });
  const { returnedTo } = await local.pay(url);
  const link = new URL(returnedTo, "https://shop.example").pathname.split("/").at(-1);
  expect.assert(link);
  const open = () => buyer.run(() => site.shop.orders.get({ link }));
  const order = await open();
  expect.assert(order);
  expect(order.returnRequests?.offers).toEqual([]);
  await local.shop.send(order.id);
  const line = order.lines.find((one) => one.variantId === cup);
  expect.assert(line);
  expect((await open())?.returnRequests?.offers).toEqual([
    { parcel: 1, things: [{ line: line.id, quantity: 2 }] },
  ]);
  const submit = () =>
    buyer.run(() =>
      requestReturn({
        link,
        once: "return",
        parcel: 1,
        line: line.id,
        quantity: 2,
        reason: "Damaged",
        shipping: "Post",
        deduction: 400,
      }),
    );
  expect((await submit()).ok).toBe(true);
  expect((await submit()).ok).toBe(true);
  expect((await open())?.returnRequests).toMatchObject({
    offers: [],
    requests: [{ state: "pending", deduction: { text: "£4.00" }, things: [{ outstanding: 2 }] }],
  });
});
