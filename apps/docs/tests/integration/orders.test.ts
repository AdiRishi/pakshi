import { money } from "pakshi";
import { expect, it } from "vitest";

import { dispatched } from "../../src/dispatch";
import { site } from "../../src/site";
import { local } from "../local";

it("keeps one mug to send when the warehouse repeats the first parcel", async () => {
  const {
    variantIds: [mug],
  } = await local.shop.addProduct({
    title: "Blue mug",
    variants: [{ price: money(15, "GBP"), stock: 2 }],
  });
  expect.assert(mug);
  await local.shop.addDelivery({ name: "Post", price: money(4, "GBP") });
  const buyer = await local.visitor();
  const { url } = await buyer.run(async () => {
    await site.shop.cart.add(mug, 2);
    return site.shop.checkout.start();
  });
  await local.pay(url);
  const [order] = await buyer.run(() => site.system.shop.orders.all());
  expect.assert(order);
  const [line] = order.lines;
  expect.assert(line);
  const send = () => buyer.run(() => dispatched(order.id, "box-1", "P012", line.id, 1));
  await send();
  await send();
  expect(await buyer.run(() => site.system.shop.orders.get({ id: order.id }))).toMatchObject({
    status: "part_sent",
    lines: [{ sent: 1 }],
    parcels: [{ tracking: "P012" }],
  });
});
