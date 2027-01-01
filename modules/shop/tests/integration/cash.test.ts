import { assert, expect, it } from "vitest";

import type { Order } from "../../src/contract/index.ts";
import { addDeliveries, addProduct, allowCash, browserOf, stockOf } from "../buyer.ts";
import { brokenRules } from "../order-rules.ts";
import { day, minute, mira, openShop, pounds } from "../site.ts";

/** Asha has ordered three jumpers for £10.33 each, with £2.00 for paying at the door. */
async function orderThree() {
  const shop = await openShop();
  await addDeliveries(shop);
  await allowCash(shop, { fee: 200 });
  const jumper = await addProduct(shop, { sizes: { S: [1033, 9] } });
  const variant = jumper.ids["S"] ?? "";
  const asha = browserOf(shop, "asha");
  await asha.add(variant, 3);
  const id = await asha.orderWithCash();
  const order = () => shop.staff("orders.get", { order: id });
  const [line] = (await order()).lines;
  const send = async (quantity: number) => {
    const items = [{ line: line?.id ?? "", quantity }];
    await shop.staff("orders.send", { id, items, tracking: null });
  };
  const report = (parcel: number, state: "delivered" | "refused" | "lost" | "back") =>
    shop.staff("orders.report", {
      id,
      parcel,
      state,
      ...(state === "back" && { unfit: [] }),
    });
  const stock = async () => (await stockOf(shop, jumper.id))(variant);
  return { shop, asha, id, order, send, report, stock, variant, line: line?.id ?? "" };
}

it("lists cash orders as placed until dispatch, then by parcel progress", async () => {
  const { shop, id, send, report } = await orderThree();
  const business = { actor: "business", staff: null } as const;
  const listed = async (status: Order["status"]) =>
    (await shop.staff("orders.all", { status, cursor: null, limit: 10 }, business)).items;

  expect(await listed("placed")).toMatchObject([{ id, status: "placed" }]);
  expect(await listed("unpaid")).toEqual([]);
  await send(1);
  expect(await listed("part_sent")).toMatchObject([{ id, status: "part_sent" }]);
  await send(2);
  expect(await listed("sent")).toMatchObject([{ id, status: "sent" }]);
  await report(1, "delivered");
  await report(2, "delivered");
  expect(await listed("delivered")).toMatchObject([{ id, status: "delivered" }]);
  expect(await listed("paid")).toEqual([]);
});

it.each([false, true])(
  "credits the late cash receipt when refunded on the payment page, issued %s",
  async (issued) => {
    const { shop, id, order, send, report } = await orderThree();
    await send(3);
    await report(1, "lost");
    await shop.staff("orders.cancel", { id });
    await shop.advance(day);
    await report(1, "delivered");
    if (issued) await shop.settle();
    const { payment } = await order();
    assert.isNotNull(payment);
    const { left, seen } = await shop.staff("money.prepare_refund", { payment, left: null });
    const refund = { payment, amount: pounds(3600), left, seen, keep: true, once: "late-cash" };
    await shop.staff("money.refund", refund);
    await shop.staff("money.refund", refund);
    await shop.settle();
    expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
      { number: "INV-0001" },
      { corrects: ["INV-0001"], gross: pounds(3600) },
      { number: "INV-0002" },
      { corrects: ["INV-0002"], gross: pounds(3600) },
    ]);
    expect(
      await shop.staff("shop.sales", { from: 0, until: shop.now() + 1, order: id }),
    ).toMatchObject({
      credited: pounds(7200),
      tax: pounds(0),
    });
  },
);

it("credits only the remainder after Shop goodwill on a rounded late receipt", async () => {
  const { shop, id, order, send, report } = await orderThree();
  await send(2);
  await send(1);
  await report(1, "delivered");
  await report(2, "lost");
  await shop.staff("orders.cancel_parcel", { id, parcel: 2, once: "lost" });
  await shop.advance(day);
  await report(2, "delivered");
  await shop.settle();
  const payment = (await order()).funding?.payments.at(-1)?.id;
  assert.isDefined(payment);
  const auth = { staff: { ...mira, passedSecondStep: true } };
  const goodwill = { id, for: { kind: "goodwill", payment, amount: pounds(500) } } as const;
  const review = await shop.staff("orders.review_refund", goodwill, auth);
  await shop.staff(
    "orders.approve_refund",
    { ...goodwill, seen: review.seen, once: "sorry" },
    auth,
  );
  const { left, seen } = await shop.staff("money.prepare_refund", { payment, left: null });
  expect(left).toEqual(pounds(600));
  const refund = { payment, amount: left, left, seen, keep: true, once: "rest" };
  await shop.staff("money.refund", refund);
  await shop.staff("money.refund", refund);
  await shop.settle();
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { number: "INV-0001", gross: pounds(3600) },
    { corrects: ["INV-0001"], gross: pounds(1002) },
    { number: "INV-0002", gross: pounds(1002) },
    { corrects: ["INV-0002"], gross: pounds(500) },
    { corrects: ["INV-0002"], gross: pounds(502) },
    { corrects: ["INV-0001"], gross: pounds(98) },
  ]);
});

it("reverses the second parcel's invoice after cancellation on the first receipt", async () => {
  const { shop, id, order, send, report } = await orderThree();
  await send(2);
  await send(1);
  await report(1, "delivered");
  const { payment } = await order();
  assert.isNotNull(payment);
  const { left, seen } = await shop.staff("money.prepare_refund", { payment, left: null });
  await shop.staff("money.refund", {
    payment,
    amount: left,
    left,
    seen,
    keep: false,
    once: "cancel",
  });
  expect((await order()).status).toBe("cancelled");
  await report(2, "delivered");
  await shop.settle();
  await shop.advance(day);
  const lost = { id, parcel: 2, state: "lost", at: shop.now() } as const;
  await shop.staff("orders.report", lost);
  await shop.staff("orders.report", lost);
  await shop.settle();
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { number: "INV-0001" },
    { corrects: ["INV-0001"], gross: pounds(3600) },
    { number: "INV-0002", gross: pounds(1002) },
    { corrects: ["INV-0002"], gross: pounds(1002) },
  ]);
});

it("invoices a late collection after cancellation and reverses only that collection", async () => {
  const { shop, id, send, report, order } = await orderThree();
  const documents = () => shop.staff("invoices.about", { source: "shop", sourceId: id });
  const sales = () => shop.staff("shop.sales", { from: 0, until: shop.now() + 1, order: id });
  await send(3);
  await report(1, "lost");
  await shop.staff("orders.cancel", { id });
  await shop.advance(day);
  const delivered = { id, parcel: 1, state: "delivered", at: shop.now() } as const;
  await shop.staff("orders.report", delivered);
  await shop.staff("orders.report", delivered);
  await shop.settle();
  expect(await order()).toMatchObject({ status: "cancelled", paid: pounds(3600) });
  expect(await sales()).toMatchObject({
    invoiced: pounds(7200),
    credited: pounds(3600),
    tax: pounds(600),
  });
  await shop.advance(day);
  const correction = { id, parcel: 1, state: "lost", at: shop.now() } as const;
  await shop.staff("orders.report", correction);
  await shop.staff("orders.report", correction);
  await shop.staff("orders.report", delivered);
  await shop.settle();
  expect(await sales()).toMatchObject({
    invoiced: pounds(7200),
    credited: pounds(7200),
    tax: pounds(0),
  });
  expect(await documents()).toMatchObject([
    { kind: "invoice", gross: pounds(3600) },
    { kind: "credit_note", corrects: ["INV-0001"], gross: pounds(3600) },
    { kind: "invoice", gross: pounds(3600), net: pounds(3000) },
    { kind: "credit_note", corrects: ["INV-0002"], gross: pounds(3600), net: pounds(3000) },
  ]);
  await shop.advance(day);
  await report(1, "delivered");
  await shop.settle();
  expect(await sales()).toMatchObject({
    invoiced: pounds(10800),
    credited: pounds(7200),
    tax: pounds(600),
  });
});

it("credits the late invoice even when the report is corrected before issuance", async () => {
  const { shop, id, send, report } = await orderThree();
  await send(3);
  await report(1, "lost");
  await shop.staff("orders.cancel", { id });
  await shop.advance(day);
  await report(1, "delivered");
  await report(1, "lost");
  await shop.settle();
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { number: "INV-0001" },
    { corrects: ["INV-0001"], gross: pounds(3600) },
    { number: "INV-0002" },
    { corrects: ["INV-0002"], gross: pounds(3600) },
  ]);
});

it("restores only the cancelled parcel's tax while the other cash parcel stays paid", async () => {
  const { shop, id, send, report } = await orderThree();
  await send(2);
  await send(1);
  await report(1, "delivered");
  await report(2, "lost");
  await shop.staff("orders.cancel_parcel", { id, once: "lost", parcel: 2 });
  await shop.advance(day);
  await report(2, "delivered");
  await shop.settle();
  const sales = () => shop.staff("shop.sales", { from: 0, until: shop.now() + 1, order: id });
  expect(await sales()).toMatchObject({
    total: pounds(3600),
    invoiced: pounds(4602),
    credited: pounds(1002),
    tax: pounds(600),
  });
  await shop.advance(day);
  await report(2, "lost");
  await shop.settle();
  expect(await sales()).toMatchObject({
    total: pounds(2500),
    invoiced: pounds(4602),
    credited: pounds(2004),
    tax: pounds(433),
  });
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { kind: "invoice", gross: pounds(3600) },
    { kind: "credit_note", corrects: ["INV-0001"], gross: pounds(1002) },
    { kind: "invoice", gross: pounds(1002), net: pounds(835) },
    { kind: "credit_note", corrects: ["INV-0002"], gross: pounds(1002) },
  ]);
});

it("credits the entire cancelled cash order after collecting only the first parcel", async () => {
  const { shop, id, send, report, order } = await orderThree();
  await send(2);
  await send(1);
  await report(1, "delivered");
  await report(2, "lost");
  await shop.staff("orders.cancel", { id });
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  expect(await order()).toMatchObject({ status: "cancelled", refunded: pounds(2500) });
  expect(
    await shop.staff("shop.sales", { from: 0, until: shop.now() + 1, order: id }),
  ).toMatchObject({
    invoiced: pounds(3600),
    credited: pounds(3600),
    tax: pounds(0),
  });
});

it("places an order that is paid at the door, in whole pounds, and tells the buyer what to pay", async () => {
  const { shop, asha, id, order } = await orderThree();
  // £30.99, £3.95 for the delivery and the fee are £36.94.
  expect(await order()).toMatchObject({
    number: "1001",
    status: "to_send",
    total: pounds(3600),
    due: pounds(3600),
    fee: { title: "Cash on delivery", amount: pounds(200) },
    paidAt: null,
  });
  expect(await asha.order(id)).toMatchObject({
    status: "placed",
    payBy: "cash",
    due: pounds(3600),
  });
  expect(shop.emails).toHaveLength(1);
  expect(shop.emails[0]?.text).toContain("£36.00");
  expect(shop.heard.map(({ name }) => name)).toEqual(["order.placed"]);
  expect(await shop.staff("orders.slips", { orders: [id] })).toMatchObject([{ collect: "£36.00" }]);
  expect(await brokenRules(shop)).toEqual({});
});

it("collects with two parcels exactly what the order costs, and is paid after the second", async () => {
  const { shop, asha, id, order, send, report } = await orderThree();
  await send(1);
  await send(2);
  expect((await order()).parcels).toMatchObject([
    { collect: pounds(1500) },
    { collect: pounds(2100) },
  ]);
  await report(1, "delivered");
  await shop.settle();
  await report(1, "delivered");
  await shop.settle();
  expect(await order()).toMatchObject({ paidAt: null, due: pounds(2100) });
  expect(await asha.order(id)).toMatchObject({
    due: pounds(2100),
    receipts: [{ purpose: "cash", amount: pounds(1500), parcel: 1 }],
    parcels: [
      { number: 1, due: null },
      { number: 2, due: pounds(2100) },
    ],
  });
  const collected = (amount: number) => ({
    name: "payment.paid",
    event: { payment: { orderId: id, source: "shop", amount: pounds(amount) } },
  });
  expect(shop.heard).toMatchObject([{ name: "order.placed" }, collected(1500)]);
  // The receipt is for £15.00, and says what the whole order costs.
  expect(shop.emails.at(-1)?.text).toMatch(
    /£15\.00[^]*Total: £36\.00[^]*To pay at the door: £21\.00/u,
  );
  await report(2, "delivered");
  await shop.settle();
  expect(await asha.order(id)).toMatchObject({ status: "delivered", due: pounds(0) });
  expect(shop.heard).toMatchObject([
    { name: "order.placed" },
    collected(1500),
    { name: "order.paid" },
    collected(2100),
  ]);
  // The courier mixed up two orders: only the money of this parcel goes.
  await report(1, "refused");
  await shop.settle();
  expect(await order()).toMatchObject({ paidAt: null, paid: pounds(2100), due: pounds(1500) });
  expect((await asha.order(id))?.receipts).toMatchObject([
    { purpose: "cash", amount: pounds(2100), parcel: 2 },
  ]);
  expect(await brokenRules(shop)).toEqual({});
});

async function replaceLostJumper() {
  const shop = await openShop();
  await addDeliveries(shop);
  await allowCash(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1000, 5] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "");
  const id = await asha.orderWithCash();
  await shop.staff("orders.send", { id, tracking: "RM1" });
  await shop.advance(5 * day);
  await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
  await shop.staff("orders.send_again", { id, parcel: 1 });
  await shop.advance(day);
  await shop.staff("orders.send", { id, tracking: "RM2" });
  const order = () => shop.staff("orders.get", { order: id });
  const receipts = () => shop.emails.filter(({ subject }) => /receipt/iu.test(subject));
  const report = async (state: "delivered" | "lost", at = shop.now()) => {
    await shop.staff(
      "orders.report",
      { id, parcel: 1, state, at },
      { actor: "business", staff: null },
    );
    await shop.settle();
  };
  return { shop, id, order, receipts, report };
}

it("counts £13 and sends one receipt when the courier repeats a late delivery after replacement dispatch", async () => {
  const { shop, id, order, receipts, report } = await replaceLostJumper();
  const at = shop.now();
  await report("delivered", at);
  expect(await order()).toMatchObject({ total: pounds(1300), paid: pounds(1300) });
  await shop.advance(5 * minute);
  await report("delivered", at);
  expect((await order()).paid).toEqual(pounds(1300));
  await shop.staff("orders.arrival_seen", { id, parcel: 1 });
  await report("delivered");
  expect((await shop.staff("orders.prepare_cancel", { id })).left).toEqual(pounds(1300));
  expect(receipts()).toMatchObject([{ text: expect.stringContaining("£13.00") }]);
  expect(shop.heard.filter(({ name }) => name === "payment.paid")).toHaveLength(1);
});

it("reverses mistaken cash on a late parcel and accepts a later collection on that parcel", async () => {
  const { shop, order, receipts, report } = await replaceLostJumper();
  const delivered = shop.now();
  await report("delivered", delivered);
  await shop.advance(day);
  await report("lost");
  await report("delivered", delivered);
  await report("delivered", delivered + minute);
  expect(await order()).toMatchObject({ paid: pounds(0), paidAt: null });
  await shop.advance(day);
  await report("delivered");
  await report("delivered");
  expect((await order()).paid).toEqual(pounds(1300));
  expect(receipts()).toHaveLength(2);
});

it("keeps the courier event on the original parcel after a replacement and a correction", async () => {
  const { shop, id, order, receipts, report } = await replaceLostJumper();
  const source = { account: "post", event: "arrival-17" };
  const arrival = { id, parcel: 1, source, state: "delivered" } as const;
  const courier = { actor: "business", staff: null } as const;
  const delivered = shop.now();
  await shop.staff("orders.report", arrival, courier);
  await shop.staff("orders.arrival_seen", { id, parcel: 1 });
  expect((await order()).parcels[0]).toMatchObject({
    state: "lost",
    arrivedAt: null,
    lateDeliveryAt: delivered,
  });
  await shop.advance(day);
  await report("lost");
  await shop.advance(day);
  await shop.staff("orders.report", arrival, courier);
  await expect(
    shop.staff("orders.report", { ...arrival, parcel: 2 }, courier),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.settle();
  expect(await order()).toMatchObject({
    paid: pounds(0),
    parcels: [
      {
        state: "lost",
        lateDeliveryAt: null,
        observations: [{ state: "lost" }, { state: "delivered", at: delivered }, { state: "lost" }],
      },
      { state: "sent", observations: [] },
    ],
  });
  expect(receipts()).toHaveLength(1);
  await shop.staff(
    "orders.report",
    { ...arrival, source: { ...source, account: "local" } },
    courier,
  );
  expect((await order()).paid).toEqual(pounds(1300));
});

it("reverses a late collection when the courier confirms a return without changing the inspection", async () => {
  const { shop, id, order, send, report, stock } = await orderThree();
  await send(3);
  await report(1, "back");
  await shop.staff("orders.send_again", { id, parcel: 1 });
  await send(3);
  await shop.advance(day);
  await report(1, "delivered");
  expect((await order()).paid).toEqual(pounds(3600));
  await shop.advance(day);
  await shop.staff("orders.report", { id, parcel: 1, state: "back", at: shop.now() });
  expect(await order()).toMatchObject({
    paid: pounds(0),
    parcels: [
      {
        state: "back",
        decided: "again",
        lateDeliveryAt: null,
        isUnseen: false,
        things: [{ unfit: 0 }],
      },
      { state: "sent" },
    ],
  });
  expect(await stock()).toEqual({ stock: 6, held: 0, toSend: 0 });
});

it("reserves cash orders and records a refused parcel when staff put it back on sale", async () => {
  const { shop, id, variant, stock, send, report } = await orderThree();
  expect(await stock()).toEqual({ stock: 6, held: 0, toSend: 3 });
  await send(1);
  await report(1, "refused");
  await report(1, "back");
  expect(await stock()).toEqual({ stock: 6, held: 0, toSend: 2 });
  await shop.staff("orders.cancel_parcel", { id, once: "restock", parcel: 1 });
  expect(await stock()).toEqual({ stock: 7, held: 0, toSend: 2 });
  const { items } = await shop.staff("stock.history", { variant, cursor: null });
  expect(items[0]).toMatchObject({ reason: "parcel", units: 1, free: 7, order: { id } });
});

it("asks for less once something was left out, on the slip as at the door", async () => {
  const { shop, id, order, send, report, line } = await orderThree();
  const things = [{ line, quantity: 2, restock: true }];
  await shop.staff("orders.take_back", { id, once: "less", from: "shelf", things });
  const [slip] = await shop.staff("orders.slips", { orders: [id] });
  await send(1);
  expect((await order()).parcels[0]).toMatchObject({ collect: pounds(1500) });
  expect(slip?.collect).toBe("£15.00");
  await report(1, "delivered");
  expect((await order()).paidAt).not.toBeNull();
});

it("can't be cancelled while the courier may take the money, and costs nothing once it is back", async () => {
  const { shop, asha, id, send, report, stock } = await orderThree();
  await send(3);
  await expect(shop.staff("orders.cancel", { id })).rejects.toThrow(
    "asks for the money at the door",
  );
  await report(1, "refused");
  await report(1, "back");
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  expect(await asha.order(id)).toMatchObject({ status: "cancelled", due: null });
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { kind: "invoice", gross: pounds(3600) },
    { kind: "credit_note", gross: pounds(3600) },
  ]);
  expect(await stock()).toEqual({ stock: 9, held: 0, toSend: 0 });
  expect(await shop.refunds()).toEqual([]);
  expect(shop.events.at(-1)?.name).toBe("order.cancelled");
  expect(await brokenRules(shop)).toEqual({});
});

it("offers cash only up to the largest order, and never to somebody who collects", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  await allowCash(shop, { most: 5000 });
  const jumper = await addProduct(shop, { sizes: { S: [3000, 9] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "");
  await expect(asha.orderWithCash({ delivery: "collect" })).rejects.toThrow("Nobody can order");
  await asha.add(jumper.ids["S"] ?? "");
  expect((await asha.get(await asha.checkout())).text).not.toContain("Cash on delivery");
});

it("sells for cash before the owner has any payment keys, and offers nothing else then", async () => {
  const shop = await openShop({ missingKeys: ["STRIPE_SECRET_KEY"] });
  await addDeliveries(shop);
  await allowCash(shop);
  const jumper = await addProduct(shop, { sizes: { S: [3000, 9] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "");
  const { text } = await asha.get(await asha.checkout());
  expect(text).toContain("Cash on delivery");
  expect(text).not.toContain("Pay now");
  expect(text).not.toContain("Collect it in Hebden");
  expect(text).toContain("Rounding -£0.95");
  const id = await asha.orderWithCash();
  expect(await shop.staff("orders.get", { order: id })).toMatchObject({ status: "to_send" });
});

it("never refunds a refused parcel out of the cash for a delivered one", async () => {
  const { shop, id, order, send, report, line } = await orderThree();
  await send(2);
  await send(1);
  await report(1, "delivered");
  await report(2, "refused");
  await report(2, "back");
  const parcel = { id, once: "refused", parcel: 2 };
  await expect(
    shop.staff("orders.cancel_parcel_and_refund", { ...parcel, amount: pounds(1002) }),
  ).rejects.toMatchObject({ code: "condition" });
  const things = [{ line, quantity: 1, restock: true }];
  expect(await shop.staff("orders.price_of", { id, from: "shelf", things })).toEqual(pounds(0));
  expect(await order()).toMatchObject({ canRefundUnsent: false });
  await shop.staff("orders.cancel_parcel", parcel);
  await shop.staff("orders.cancel_parcel", parcel);
  await shop.settle();
  expect(await order()).toMatchObject({
    refunded: null,
    due: pounds(0),
    funding: { paid: pounds(2500), refunded: pounds(0) },
  });
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { kind: "invoice", gross: pounds(3600) },
    { kind: "credit_note", gross: pounds(1002), net: pounds(835) },
  ]);
  expect(
    await shop.staff("shop.sales", { from: 0, until: shop.now() + 1, order: id }),
  ).toMatchObject({
    total: pounds(2500),
    credited: pounds(1002),
    tax: pounds(433),
    refunded: pounds(0),
    pending: pounds(0),
  });
  expect(await shop.refunds()).toEqual([]);
});

it("keeps the original payment date and the sale of two jumpers after a refund for one", async () => {
  const { shop, id, order, send, report, line } = await orderThree();
  await send(3);
  await report(1, "delivered");
  const { paidAt } = await order();
  await shop.advance(day);
  await shop.staff("orders.take_back_and_refund", {
    id,
    once: "one",
    from: "buyer",
    things: [{ line, quantity: 1, restock: true }],
    amount: pounds(1002),
  });
  await shop.settle();
  expect(await order()).toMatchObject({ paidAt, isDueAtDoor: false, due: pounds(0) });
  expect(await shop.staff("orders.prepare_cancel", { id })).toMatchObject({ left: pounds(2598) });
  expect(
    await shop.staff("shop.sales", { from: shop.now() - 2 * day, until: shop.now() + 1 }),
  ).toMatchObject({
    orders: 1,
    total: pounds(3600),
    pending: pounds(1002),
    refunded: pounds(0),
    things: [{ quantity: 2 }],
  });
});

it("reprints a slip for each parcel that still has cash to collect", async () => {
  const { shop, id, send, report } = await orderThree();
  await send(1);
  await send(2);
  const print = () => shop.staff("orders.slips", { orders: [id] });
  expect(await print()).toMatchObject([
    { collect: "£15.00", things: [{ quantity: 1 }] },
    { collect: "£21.00", things: [{ quantity: 2 }] },
  ]);
  await report(1, "delivered");
  expect(await print()).toMatchObject([{ collect: "£21.00", things: [{ quantity: 2 }] }]);
});

it("counts only the cash that arrived after a delivery report was corrected", async () => {
  const { shop, id, order, send, report } = await orderThree();
  const from = Date.parse("2027-03-10T00:00:00Z");
  const until = from + day;
  await send(1);
  await send(2);
  expect(await shop.staff("shop.sales", { from, until })).toMatchObject({
    orders: 0,
    total: pounds(0),
  });
  await report(1, "delivered");
  await report(2, "delivered");
  await shop.settle();
  await report(2, "back");
  await shop.staff("orders.cancel_parcel", { id, once: "back", parcel: 2 });
  expect(await shop.staff("shop.sales", { from, until })).toMatchObject({
    orders: 1,
    total: pounds(1500),
    refunded: pounds(0),
    things: [{ quantity: 1 }],
  });
  expect(await shop.staff("shop.sales_over_time", { steps: [from], until })).toMatchObject([
    { orders: 1, total: pounds(1500) },
  ]);
  expect((await shop.staff("shop.export_orders", { from, until })).csv).toContain(
    ",3.95,36.00,15.00,",
  );
  expect(await order()).toMatchObject({ paid: pounds(1500) });
  await shop.settle();
  expect(shop.heard.filter(({ name }) => name === "order.paid")).toHaveLength(1);
});

it("quotes the cash left from both parcels before cancelling the order", async () => {
  const { shop, id, order, send, report } = await orderThree();
  await send(1);
  await send(2);
  await report(1, "delivered");
  await report(2, "delivered");
  expect(await shop.staff("orders.prepare_cancel", { id })).toMatchObject({
    left: pounds(3600),
    wasByHand: true,
  });
  await shop.staff("orders.cancel", { id });
  expect(await order()).toMatchObject({ status: "cancelled", refunded: pounds(3600) });
});

it("refuses a changed cash fee on the site's checkout even when the rounded total is the same", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  await allowCash(shop, { fee: 200 });
  const jumper = await addProduct(shop, { sizes: { S: [1800, 1] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "");
  const checkout = new URL(await asha.checkout()).pathname.split("/").at(-1) ?? "";
  const ask = { checkout, language: null };
  const who = { visitor: asha.visitor };
  const open = async () => {
    const quote = await shop.call("shop.open_checkout", { ...ask, chosen: {}, from: "GB" }, who);
    return quote && "lines" in quote
      ? quote.deliveries.find(({ id }) => id === "post")?.cash
      : null;
  };
  const typed = {
    name: "Asha Verma",
    email: "asha@home.example",
    country: "GB",
    line1: "1 Mill Street",
    city: "Leeds",
    postcode: "LS1 1AA",
    delivery: "post",
    payBy: "cash",
  };
  const place = (seen: string) => shop.call("shop.place_order", { ...ask, seen, typed }, who);
  const first = await open();
  expect(first).toMatchObject({ fee: pounds(200), total: pounds(2300) });
  await allowCash(shop, { fee: 204 });
  await expect(place(first!.seen)).rejects.toMatchObject({ code: "condition" });
  const current = await open();
  expect(current).toMatchObject({ fee: pounds(204), total: pounds(2300) });
  const { url } = await place(current!.seen);
  const link = new URL(url).pathname.split("/").at(-1) ?? "";
  expect(await shop.call("shop.orders.get", { link }, who)).toMatchObject({
    status: "placed",
    payBy: "cash",
    due: pounds(2300),
  });
});

it("requires individual review before overriding a refused parcel and collecting cash", async () => {
  const { shop, id, order, send, report } = await orderThree();
  await send(1);
  await send(2);
  const sent = () =>
    shop.staff("orders.list", { show: "sent", search: null, cursor: null, total: true });
  const before = await sent();
  await report(2, "refused");
  const after = await sent();
  expect(after.seen).not.toBe(before.seen);
  await shop.advance(1000);
  await report(2, "refused");
  expect((await sent()).seen).toBe(after.seen);
  const [chosen] = after.items;
  if (!chosen) throw new Error("Missing sent order");
  expect(chosen.status).toBe("sent");
  await expect(
    shop.staff("orders.mark_delivered", { id, revision: chosen.revision }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await order()).toMatchObject({
    parcels: [{ state: "sent" }, { state: "refused" }],
    due: pounds(3600),
  });
});

it("keeps a reviewed cash delivery valid after a repeat sent scan and an older refusal", async () => {
  const { shop, id, asha, send } = await orderThree();
  await send(1);
  await send(2);
  const list = { show: "sent", search: null, cursor: null, total: true } as const;
  const before = await shop.staff("orders.list", list);
  const [chosen] = before.items;
  if (!chosen) throw new Error("Missing sent order");
  const start = shop.now();
  await shop.advance(1000);
  await shop.staff("orders.report", { id, parcel: 1, state: "sent", at: start + 1000 });
  await shop.staff("orders.report", { id, parcel: 1, state: "refused", at: start + 500 });
  expect((await shop.staff("orders.list", list)).seen).toBe(before.seen);
  await shop.staff("orders.mark_delivered", { id, revision: chosen.revision });
  await shop.settle();
  expect(await asha.order(id)).toMatchObject({
    status: "delivered",
    parcels: [{ state: "delivered" }, { state: "delivered" }],
    due: pounds(0),
  });
  expect(shop.heard.filter(({ name }) => name === "payment.paid")).toMatchObject([
    { event: { payment: { orderId: id, amount: pounds(1500) } } },
    { event: { payment: { orderId: id, amount: pounds(2100) } } },
  ]);
});

it("uses the cash receipt of the returned parcel even when the same variant shipped twice", async () => {
  const { shop, id, order, send, report, line } = await orderThree();
  await send(1);
  await send(2);
  await report(1, "delivered");
  await report(2, "delivered");
  const { funding, revision } = await order();
  const received = funding?.payments.find((payment) => payment.amount.$money[0] === 2100);
  expect(received).toBeDefined();
  await shop.staff("orders.inspect_return", {
    id,
    revision,
    once: "second",
    from: "buyer",
    parcel: 2,
    things: [{ line, quantity: 1, restock: true }],
  });
  const auth = { staff: { ...mira, passedSecondStep: true } };
  const input = { id, for: { kind: "return", inspection: "second" } } as const;
  const review = await shop.staff("orders.review_refund", input, auth);
  expect(review.parts).toMatchObject([
    { payment: received?.id, amount: pounds(1002), wasByHand: true },
  ]);
  await shop.staff("orders.approve_refund", { ...input, seen: review.seen, once: "cash" }, auth);
  await shop.settle();
  const refunds = await shop.staff("orders.refunds", { id });
  expect(refunds).toMatchObject([
    {
      parts: [{ state: "by_hand", payment: received?.id, amount: pounds(1002), nextCheckAt: null }],
    },
  ]);
  const part = refunds[0]?.parts[0];
  assert.isDefined(part);
  await expect(
    shop.staff("orders.retry_refund", { id, refund: part.refund }, auth),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await shop.refunds()).toEqual([]);
});

it("credits the full uncollected invoice once when the courier returns the order", async () => {
  const { shop, id, order, stock, send, report, line } = await orderThree();
  await send(3);
  await report(1, "refused");
  await shop.staff("orders.report", { id, parcel: 1, state: "back" });
  const inspection = {
    id,
    once: "failed-delivery",
    revision: (await order()).revision,
    from: "carrier",
    parcel: 1,
    things: [{ line, quantity: 3, restock: true }],
  } as const;
  await shop.staff("orders.inspect_return", inspection);
  await shop.staff("orders.inspect_return", inspection);
  await shop.settle();
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { kind: "invoice", gross: pounds(3600), net: pounds(3000) },
    { kind: "credit_note", corrects: ["INV-0001"], gross: pounds(3600), net: pounds(3000) },
  ]);
  expect(await order()).toMatchObject({
    status: "cancelled",
    review: null,
    returns: [{ resolution: "cancelled", amount: null }],
    funding: { paid: pounds(0), goingBack: pounds(0), due: pounds(0), payments: [] },
  });
  expect(
    await shop.staff("shop.sales", { from: 0, until: shop.now() + 1, order: id }),
  ).toMatchObject({
    total: pounds(0),
    invoiced: pounds(3600),
    credited: pounds(3600),
    tax: pounds(0),
    refunded: pounds(0),
    pending: pounds(0),
  });
  await expect(
    shop.staff(
      "orders.review_refund",
      { id, for: { kind: "return", inspection: inspection.once } },
      { staff: { ...mira, passedSecondStep: true } },
    ),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await shop.staff("orders.refunds", { id })).toEqual([]);
  expect(await shop.refunds()).toEqual([]);
  expect(await stock()).toEqual({ stock: 9, held: 0, toSend: 0 });
});
