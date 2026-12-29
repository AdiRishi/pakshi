import { assert } from "vitest";

import { addDeliveries, addProduct, browserOf, stockOf } from "./buyer.ts";
import { openShop } from "./site.ts";

export async function splitOrder() {
  const shop = await openShop({ hear: ["order.sent"] });
  await addDeliveries(shop);
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  const shirts = await addProduct(shop, {
    title: "Oxford shirt",
    sizes: { S: [3000, 3], M: [3000, 3], L: [3000, 2] },
  });
  const coat = await addProduct(shop, { title: "Field coat", sizes: { M: [6000, 2] } });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(shirts.ids["S"] ?? "");
  await shop.advance(1);
  await buyer.add(shirts.ids["M"] ?? "");
  await shop.advance(1);
  await buyer.add(coat.ids["M"] ?? "");
  const id = await buyer.buy({ delivery: "post" });
  const show = () => shop.staff("orders.get", { order: id });
  const link = (await buyer.order(id))?.toPay;
  assert.isOk(link);
  return {
    shop,
    shirts,
    buyer,
    id,
    show,
    link,
    stock: async () => (await stockOf(shop, coat.id))(coat.ids["M"]),
  };
}
