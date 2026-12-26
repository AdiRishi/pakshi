import { expect, it } from "vitest";

import { tidy } from "../../src/tidy.ts";
import { addDeliveries, addProduct, browserOf, stockOf } from "../buyer.ts";
import { day, openShop, pounds, type Shop } from "../site.ts";

const post = { delivery: "post" };

/** A shop with so many jumpers for £10.00, where the post costs £3.95. */
async function openWith(stock: number) {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1000, stock] } });
  const variant = jumper.ids["S"] ?? "";
  return { shop, jumper, variant, left: async () => (await stockOf(shop, jumper.id))(variant) };
}
/** Goes on to pay, and gives the order with its payment. */
async function order(shop: Shop, variant: string, who: string, quantity: number) {
  const buyer = browserOf(shop, who);
  await buyer.add(variant, quantity);
  const url = await buyer.goToPay(post);
  const [row] = await shop.rows("SELECT id, payment_id FROM shop_orders ORDER BY rowid DESC");
  return { buyer, url, id: String(row?.["id"]), payment: String(row?.["payment_id"]) };
}
const today = (shop: Shop) => new Date(shop.now()).toISOString().slice(0, 10);
const payInCash = (shop: Shop, payment: string) =>
  shop.staff("money.record", { payment, way: "cash", day: today(shop), buyer: null });
const neverCame = async (shop: Shop, payment: string, due: string | null = null) => {
  const { left } = await shop.staff("money.payment", { id: payment });
  const wrong = { payment, left, reason: "Another Asha paid", outcome: "owed", due } as const;
  return (await shop.staff("money.was_a_mistake", wrong)).instead ?? "";
};
const stateOf = async (shop: Shop, id: string) =>
  (await shop.rows("SELECT state FROM shop_orders WHERE id = ?", id))[0]?.["state"];

it("writes down the disputes of all buyers, also about an order that was deleted long ago", async () => {
  const { shop, variant } = await openWith(9);
  await shop.bankAnswersRefunds("refused");
  const asha = await order(shop, variant, "asha", 1);
  const { bank } = await asha.buyer.agree(asha.url);
  await shop.pay(bank ?? "", { days: 3 });
  await asha.buyer.comeBack(asha.url);
  // Staff cancel it while the money is on its way, and the card takes nothing back.
  await shop.call("payments.refund", {
    payment: asha.payment,
    record: null,
    amount: null,
    keep: null,
    once: null,
  });
  await shop.advance(4 * day);
  await shop.advance(32 * day);
  await shop.during(tidy());
  expect(await shop.rows("SELECT 1 FROM shop_orders")).toEqual([]);

  const ben = browserOf(shop, "ben");
  await ben.add(variant);
  await ben.buy(post);
  for (const { reference } of await shop.paymentsAtBank()) await shop.dispute(reference, 200);
  await shop.compareWithBank();
  const disputes = await shop.rows("SELECT 1 FROM payments_refunds WHERE kind = 'dispute'");
  expect(disputes).toHaveLength(2);
});

it("lets staff hear that an order can't wait again because others have its things", async () => {
  const { shop, jumper, variant, left } = await openWith(5);
  const asha = await order(shop, variant, "asha", 3);
  await payInCash(shop, asha.payment);
  const ben = await order(shop, variant, "ben", 2);
  await ben.buyer.agree(ben.url);
  await shop.staff("shop.change_stock", {
    once: "count",
    changes: [{ product: jumper.id, variant, from: 2, to: 0 }],
  });
  await expect(neverCame(shop, asha.payment)).rejects.toThrow("There isn't enough");
  expect(await stateOf(shop, asha.id)).toBe("paid");
  expect(await left()).toMatchObject({ stock: 0, toSend: 3 });
  expect(await shop.staff("money.payment", { id: asha.payment })).toMatchObject({
    standing: "paid",
    instead: null,
  });
});

it("leaves the new cart of a buyer alone while their bank takes its time", async () => {
  const { shop, variant } = await openWith(9);
  const { buyer, url } = await order(shop, variant, "asha", 2);
  const { bank } = await buyer.agree(url);
  await shop.pay(bank ?? "", { days: 3 });
  await buyer.comeBack(url);
  expect((await buyer.cart()).count).toBe(0);
  await buyer.add(variant, 1);
  await shop.advance(day);
  expect((await buyer.cart()).count).toBe(1);
  await shop.advance(3 * day);
  expect(await shop.rows("SELECT state FROM shop_orders")).toEqual([{ state: "paid" }]);
  expect((await buyer.cart()).count).toBe(1);
});

it("counts a sent order as sold until nobody can pay it any more", async () => {
  const { shop, variant } = await openWith(9);
  const { payment, id } = await order(shop, variant, "asha", 3);
  await payInCash(shop, payment);
  await shop.staff("shop.mark_sent", { id, trackingUrl: null });
  const instead = await neverCame(shop, payment);
  const sales = async () => shop.staff("shop.sales", { from: 0, until: shop.now() + day });
  expect(await sales()).toMatchObject({ refunded: pounds(0) });
  await shop.staff("money.take_bill_back", { payment: instead, cancels: false });
  expect(await stateOf(shop, id)).toBe("sent");
  expect(await sales()).toMatchObject({ refunded: pounds(3395) });
});

it("tells the site when the bill of an order that was sent is paid", async () => {
  const { shop, variant } = await openWith(9);
  const { buyer, payment, id } = await order(shop, variant, "asha", 3);
  await payInCash(shop, payment);
  await shop.staff("shop.mark_sent", { id, trackingUrl: null });
  await payInCash(shop, await neverCame(shop, payment));
  await shop.settle();
  expect(shop.events.map(({ name }) => name)).toEqual(["order.paid", "payment.paid"]);
  expect(await buyer.order(id)).toMatchObject({ status: "sent" });
});

it("asks nobody to pay for an order that is cancelled", async () => {
  const { shop, variant } = await openWith(9);
  const { payment, id } = await order(shop, variant, "asha", 3);
  await payInCash(shop, payment);
  await shop.staff("shop.cancel_order", { id });
  await expect(neverCame(shop, payment)).rejects.toMatchObject({ code: "not_found" });
  expect(await stateOf(shop, id)).toBe("cancelled");
});
