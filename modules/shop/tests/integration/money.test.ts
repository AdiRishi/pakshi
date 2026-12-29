import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, browserOf, startedOrder, stockOf } from "../buyer.ts";
import { day, mira, openShop, pounds, type Shop } from "../site.ts";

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
  const { url, bank } = await buyer.goToPay(post);
  return { buyer, url, bank, ...(await startedOrder(shop)) };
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
  (await shop.rows("SELECT status FROM shop_orders WHERE id = ?", id))[0]?.["status"];

it("closes an unpaid test checkout before recording cash for the same order", async () => {
  const { shop, variant } = await openWith(1);
  shop.useAccount("test:pretend");
  const { bank, id, payment } = await order(shop, variant, "asha", 1);
  assert.isOk(bank);
  await payInCash(shop, payment);
  expect(await shop.pay(bank)).toBe(false);
  expect((await shop.staff("orders.get", { order: id })).funding).toMatchObject({
    paid: pounds(1395),
    isTest: false,
  });
});

it("requires staff confirmation after key rotation and returns a duplicate without hiding cash", async () => {
  const { shop, variant } = await openWith(1);
  shop.useAccount("test:pretend");
  const { bank, payment } = await order(shop, variant, "asha", 1);
  assert.isOk(bank);
  shop.useAccount("pretend");
  await expect(payInCash(shop, payment)).rejects.toMatchObject({
    code: "invalid",
    fields: ["checked"],
  });
  await shop.staff("money.record", {
    payment,
    way: "cash",
    day: today(shop),
    buyer: null,
    checked: true,
  });
  shop.useAccount("test:pretend");
  await shop.pay(bank);
  await shop.compareWithBank();
  await shop.compareWithBank();
  expect(await shop.refunds()).toMatchObject([{ payment: `checkout/${bank}`, minorUnits: 1395 }]);
  expect(await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 })).toMatchObject({
    orders: 1,
    total: pounds(1395),
    refunded: pounds(0),
  });
  const reader = { staff: { ...mira, permissions: ["payments.read"] as const } };
  expect(await shop.staff("money.payment", { id: payment }, reader)).toMatchObject({
    standing: "paid",
    byHand: "cash",
    isTest: false,
    retained: pounds(1395),
    attempts: [
      { id: bank, state: "paid" },
      { byHand: "cash", state: "paid" },
    ],
    refunds: [{ amount: pounds(1395), state: "done" }],
  });
  expect(await shop.staff("money.about", { about: { accountId: "asha" } })).toMatchObject({
    paid: [pounds(1395)],
    payments: [{ id: payment, isTest: false }],
  });
});

it("refuses cash if the bank collected the order payment first", async () => {
  const { shop, variant } = await openWith(1);
  shop.useAccount("test:pretend");
  const { bank, payment } = await order(shop, variant, "asha", 1);
  assert.isOk(bank);
  await shop.pay(bank);
  await expect(payInCash(shop, payment)).rejects.toMatchObject({ code: "condition" });
  expect(await shop.staff("money.payment", { id: payment })).toMatchObject({
    standing: "paid",
    byHand: null,
    isTest: true,
  });
});

it("waits again for the money of an order that lost a piece before its cash turned out to be a mistake", async () => {
  const { shop, variant, left } = await openWith(9);
  const { id, payment } = await order(shop, variant, "asha", 2);
  await payInCash(shop, payment);
  const [line] = (await shop.staff("orders.get", { order: id })).lines;
  const things = [{ line: line?.id ?? "", quantity: 1, restock: true }];
  await shop.staff("orders.take_back", { id, once: "one", from: "shelf", things });
  await neverCame(shop, payment, "2027-03-13");
  expect(await shop.staff("orders.waiting", {})).toMatchObject({ toSend: 0, toCollect: 0 });
  await shop.advance(4 * day);
  expect(await stateOf(shop, id)).toBe("cancelled");
  expect(await left()).toEqual({ stock: 9, held: 0, toSend: 0 });
});

it("doesn't pack an order that comes back from the post before anybody has paid it", async () => {
  const { shop, variant, left } = await openWith(9);
  const { buyer, id, payment } = await order(shop, variant, "asha", 2);
  await payInCash(shop, payment);
  const { parcel } = await shop.staff("orders.send", { id, tracking: null });
  await neverCame(shop, payment, "2027-03-13");
  expect(await buyer.order(id)).toMatchObject({ status: "sent" });
  expect(await shop.staff("orders.get", { order: id })).toMatchObject({
    paid: pounds(0),
    refunded: null,
  });
  await shop.staff("orders.step_back", { id, parcel, from: "sent" });
  expect(await buyer.order(id)).toMatchObject({ status: "unpaid" });
  expect(await left()).toEqual({ stock: 7, held: 0, toSend: 2 });
  await shop.advance(4 * day);
  expect(await shop.attention()).toMatchObject([{ title: "Order 1001 isn't paid" }]);
});

it("keeps an order that was paid on its last evening while the bank doesn't answer", async () => {
  const { shop, variant } = await openWith(9);
  const { buyer, id, payment } = await order(shop, variant, "asha", 2);
  await payInCash(shop, payment);
  const { link } = await shop.staff("money.payment", {
    id: await neverCame(shop, payment, "2027-03-13"),
  });
  await shop.advance(Date.parse("2027-03-13T20:00:00Z") - shop.now());
  const { bank } = await buyer.agree(link ?? "");
  await shop.pay(bank ?? "");
  await shop.bankAnswers(false);
  await shop.advance(day);
  expect(await buyer.order(id)).toMatchObject({ status: "unpaid" });
  expect(await shop.staff("money.alerts", {})).toMatchObject([{ title: "Order 1001, Asha Verma" }]);
  await shop.bankAnswers(true);
  await shop.advance(day);
  expect(await buyer.order(id)).toMatchObject({ status: "paid" });
  expect(await shop.staff("money.alerts", {})).toEqual([]);
  expect(shop.emails.map(({ subject }) => subject)).not.toContain("Your order 1001 is cancelled");
});

it("keeps an order that was paid in time on a page that the bank couldn't close", async () => {
  const { shop, variant } = await openWith(9);
  const { buyer, id, payment } = await order(shop, variant, "asha", 2);
  await payInCash(shop, payment);
  const { link } = await shop.staff("money.payment", {
    id: await neverCame(shop, payment, "2027-03-13"),
  });
  await shop.advance(Date.parse("2027-03-13T23:00:00Z") - shop.now());
  await shop.bankCloses(false);
  const { bank } = await buyer.agree(link ?? "");
  // Somebody else opens the link, so Pakshi gives the first page up.
  await browserOf(shop, "ben").agree(link ?? "");
  await shop.advance(45 * 60_000);
  await shop.pay(bank ?? "");
  await shop.advance(day);
  expect(await buyer.order(id)).toMatchObject({ status: "paid" });
  expect(await shop.refunds()).toEqual([]);
});

it("cancels an unpaid order on the next hourly check after a day of bank silence", async () => {
  const { shop, variant } = await openWith(9);
  const { buyer, id, payment } = await order(shop, variant, "asha", 2);
  await payInCash(shop, payment);
  const { link } = await shop.staff("money.payment", {
    id: await neverCame(shop, payment, "2027-03-13"),
  });
  await shop.advance(Date.parse("2027-03-13T23:50:00Z") - shop.now());
  await buyer.agree(link ?? "");
  await shop.bankAnswers(false);
  // The 40-minute checkout hold moves the midnight deadline to 00:30.
  await shop.advance(Date.parse("2027-03-15T00:40:00Z") - shop.now());
  expect(await buyer.order(id)).toMatchObject({ status: "unpaid" });
  await shop.bankAnswers(true);
  await shop.advance(Date.parse("2027-03-15T01:29:00Z") - shop.now());
  expect(await buyer.order(id)).toMatchObject({ status: "unpaid" });
  await shop.advance(Date.parse("2027-03-15T01:31:00Z") - shop.now());
  expect(await buyer.order(id)).toMatchObject({ status: "cancelled" });
});

it("tells the buyer by when to pay an order, and that it ends then", async () => {
  const { shop, variant } = await openWith(9);
  const { buyer, payment } = await order(shop, variant, "asha", 2);
  await payInCash(shop, payment);
  const { link } = await shop.staff("money.payment", {
    id: await neverCame(shop, payment, "2027-03-13"),
  });
  const says = "Please pay it by 13 March 2027. After that day we cancel the order.";
  expect((await buyer.get(link ?? "")).text).toContain(says);
  await shop.advance(3 * day);
  const [mistake, lastDay] = shop.emails.slice(-2);
  for (const email of [mistake, lastDay])
    expect(email?.text?.replaceAll(/\s+/gu, " ")).toContain(says);
  expect(lastDay?.subject).toBe("Still to pay: Order 1001");
});

it("applies a late dispute to the outstanding refund after the cancelled order expires", async () => {
  const { shop, variant } = await openWith(9);
  await shop.bankAnswersRefunds("refused");
  const asha = await order(shop, variant, "asha", 1);
  await shop.pay(asha.bank ?? "", { days: 3 });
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
  await shop.runJob("shop.tidy", {});
  await expect(shop.staff("orders.get", { order: asha.id })).rejects.toMatchObject({
    code: "not_found",
  });

  const ben = browserOf(shop, "ben");
  await ben.add(variant);
  const id = await ben.buy(post);
  const { payment } = await shop.staff("orders.get", { order: id });
  assert.isNotNull(payment);
  const paid = await shop.paymentsAtBank();
  expect(paid).toHaveLength(2);
  for (const { reference } of paid) await shop.dispute(reference, 200);
  await shop.compareWithBank();
  await shop.compareWithBank();
  const disputed = await shop.staff("money.payments", {
    show: "disputed",
    search: "",
    cursor: null,
  });
  expect(disputed.items.map(({ id }) => id).toSorted()).toEqual([asha.payment, payment].toSorted());
  expect(await shop.staff("money.payment", { id: asha.payment })).toMatchObject({
    standing: "cancelled",
    refunds: [
      { state: "failed", amount: pounds(1195) },
      { state: "done", amount: pounds(200) },
    ],
  });
  expect(await shop.staff("money.payment", { id: payment })).toMatchObject({
    disputed: pounds(200),
    retained: pounds(1195),
    refunds: [{ state: "done", amount: pounds(200) }],
  });
});

it("keeps the things of an order that waits for its money again, also if there are fewer now", async () => {
  const { shop, jumper, variant, left } = await openWith(5);
  const asha = await order(shop, variant, "asha", 3);
  await payInCash(shop, asha.payment);
  await order(shop, variant, "ben", 2);
  await shop.staff("stock.count", {
    once: "count",
    changes: [{ product: jumper.id, variant, revision: 1, from: 5, to: 3 }],
  });
  await neverCame(shop, asha.payment);
  expect(await left()).toEqual({ stock: 0, held: 2, toSend: 3 });
  expect(await asha.buyer.order(asha.id)).toMatchObject({ status: "unpaid", due: pounds(3395) });
});

it("leaves the new cart of a buyer alone while their bank takes its time", async () => {
  const { shop, variant } = await openWith(9);
  const { buyer, id, url, bank } = await order(shop, variant, "asha", 2);
  await shop.pay(bank ?? "", { days: 3 });
  await buyer.comeBack(url);
  expect((await buyer.cart()).count).toBe(0);
  await buyer.add(variant, 1);
  await shop.advance(day);
  expect((await buyer.cart()).count).toBe(1);
  await shop.advance(3 * day);
  expect(await buyer.order(id)).toMatchObject({ status: "paid", paid: pounds(2395) });
  expect((await buyer.cart()).count).toBe(1);
});

it("excludes a mistaken receipt and the unpaid replacement bill from sales", async () => {
  const { shop, variant } = await openWith(9);
  const { payment, id } = await order(shop, variant, "asha", 3);
  await payInCash(shop, payment);
  await shop.staff("orders.send", { id, tracking: null });
  const instead = await neverCame(shop, payment);
  const sales = async () => shop.staff("shop.sales", { from: 0, until: shop.now() + day });
  expect(await sales()).toMatchObject({ orders: 0, total: pounds(0), refunded: pounds(0) });
  await shop.staff("money.take_bill_back", { payment: instead, cancels: false });
  expect(await stateOf(shop, id)).toBe("placed");
  expect((await shop.staff("orders.funding", { id })).due).toEqual(pounds(0));
  expect(await sales()).toMatchObject({ orders: 0, total: pounds(0), refunded: pounds(0) });
});

it("shows the replacement bill after dispatch and settles it against the same invoice", async () => {
  const { shop, variant } = await openWith(9);
  const { buyer, payment, id } = await order(shop, variant, "asha", 3);
  await payInCash(shop, payment);
  await shop.staff("orders.send", { id, tracking: null });
  await shop.settle();
  const bills = () => shop.staff("invoices.about", { source: "shop", sourceId: id });
  const original = await bills();
  expect(original).toHaveLength(1);
  const replacement = await neverCame(shop, payment);
  const { link } = await shop.staff("money.payment", { id: replacement });
  assert.isNotNull(link);
  const due = pounds(3395);
  expect(await shop.staff("orders.funding", { id })).toMatchObject({ paid: pounds(0), due });
  expect((await shop.staff("orders.get", { order: id })).funding).toMatchObject({ due });
  expect(
    (await shop.staff("orders.list", { show: "all", cursor: null, search: null })).items,
  ).toMatchObject([{ id, funding: { due } }]);
  expect(await buyer.order(id)).toMatchObject({
    status: "sent",
    due,
    toPay: { amount: due, url: link },
  });
  expect(await bills()).toEqual(original);
  const { bank } = await buyer.agree(link);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await shop.bankAnswers(false);
  await buyer.comeBack(link);
  const pending = await buyer.order(id);
  expect(pending).toMatchObject({ due, checking: due, toPay: null });
  const check = pending?.checkUrl;
  assert.isOk(check);
  await shop.bankAnswers(true);
  await buyer.send(check, {});
  await shop.settle();
  expect(shop.events).toMatchObject([
    { name: "order.paid" },
    { name: "payment.paid", event: { payment: { id: payment, source: "shop" } } },
    { name: "payment.paid", event: { payment: { id: replacement, source: "shop" } } },
  ]);
  expect(await buyer.order(id)).toMatchObject({ status: "sent", due: pounds(0), toPay: null });
  expect(await shop.staff("orders.funding", { id })).toMatchObject({ paid: due, due: pounds(0) });
  expect(await bills()).toEqual(original);
});

it("asks nobody to pay for an order that is cancelled", async () => {
  const { shop, variant } = await openWith(9);
  const { payment, id } = await order(shop, variant, "asha", 3);
  await payInCash(shop, payment);
  await shop.staff("orders.cancel", { id });
  await expect(neverCame(shop, payment)).rejects.toMatchObject({ code: "not_found" });
  expect(await stateOf(shop, id)).toBe("cancelled");
});
