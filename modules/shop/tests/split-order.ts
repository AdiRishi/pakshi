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

export async function twoParcels() {
  const order = await splitOrder();
  const { shop, buyer, id, show, link } = order;
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await shop.bankAnswers(false);
  await buyer.comeBack(link.url);
  await shop.bankAnswers(true);
  await buyer.comeBack(link.url);
  const { lines, funding } = await show();
  const [first, second] = lines;
  assert.isDefined(first);
  assert.isDefined(second);
  assert.isNotNull(funding);
  const [deposit, balance] = funding.payments;
  assert.isDefined(deposit);
  assert.isDefined(balance);
  const things = [
    { line: first.id, quantity: 1, restock: true },
    { line: second.id, quantity: 1, restock: false },
  ];
  await shop.staff("orders.send", {
    id,
    tracking: "shirts",
    items: things.map(({ line, quantity }) => ({ line, quantity })),
  });
  await shop.staff("orders.send", { id, tracking: "coat" });
  return { ...order, things, deposit: deposit.id, balance: balance.id };
}
