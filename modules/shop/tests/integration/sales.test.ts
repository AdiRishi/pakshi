import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, browserOf } from "../buyer.ts";
import { mira, openShop, pounds } from "../site.ts";
import { splitOrder } from "../split-order.ts";

async function testPurchase() {
  const shop = await openShop();
  shop.useAccount("test:pretend");
  await addDeliveries(shop);
  const coat = await addProduct(shop, { sizes: { M: [12000, 1] } });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(coat.ids["M"] ?? "");
  const id = await buyer.buy({ delivery: "post" });
  const { personId, payment, funding } = await shop.staff("orders.get", { order: id });
  assert.isNotNull(personId);
  assert.isNotNull(payment);
  expect(funding).toMatchObject({ isTest: true, paid: pounds(12000) });

  const verified = { staff: { ...mira, passedSecondStep: true } };
  const input = { id, for: { kind: "goodwill", payment, amount: pounds(1200) } } as const;
  const { seen, credits } = await shop.staff("orders.review_refund", input, verified);
  await shop.staff("orders.approve_refund", { ...input, once: "test", seen }, verified);
  await shop.settle();
  return { shop, id, person: personId, credits };
}

it("keeps test orders out of sales, exports and the buyer's purchase history", async () => {
  const { shop, person } = await testPurchase();
  const range = { from: 0, until: shop.now() + 1 };
  expect(await shop.staff("shop.sales", range)).toMatchObject({
    orders: 0,
    total: pounds(0),
    tax: pounds(0),
    invoiced: pounds(0),
    goodwill: pounds(0),
    recent: [],
    things: [],
  });
  expect(await shop.staff("orders.of_people", { people: [person] })).toEqual([]);
  expect(await shop.staff("orders.history", { person })).toMatchObject({ orders: [], totals: [] });
  expect((await shop.staff("shop.export_orders", range)).csv.split("\r\n")).toHaveLength(2);
  expect((await shop.staff("shop.export_sales", { steps: [0], until: range.until })).csv).toContain(
    ",0,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,GBP",
  );
});

it("does not issue a tax invoice or credit note for a successful test charge", async () => {
  const { shop, id, credits } = await testPurchase();
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toEqual([]);
  expect(credits).toEqual([]);
});

it("invoices a real balance payment after a declined test attempt", async () => {
  const { shop, buyer, id, link } = await splitOrder();
  shop.useAccount("test:pretend");
  const first = await buyer.agree(link.url);
  assert.isNotNull(first.bank);
  await shop.pay(first.bank, { bounces: true });
  await buyer.comeBack(link.url);
  expect((await buyer.order(id))?.declined).toBe(true);
  shop.useAccount("pretend");
  const retry = await buyer.agree(link.url);
  assert.isNotNull(retry.bank);
  await shop.pay(retry.bank);
  await buyer.comeBack(link.url);
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { gross: pounds(12000) },
  ]);
  expect(await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 })).toMatchObject({
    orders: 1,
    total: pounds(12000),
    tax: pounds(2000),
  });
});

it("allows a carrier refund of a test purchase without requiring an invoice", async () => {
  const shop = await openShop();
  shop.useAccount("test:pretend");
  await addDeliveries(shop);
  const shirt = await addProduct(shop, { sizes: { S: [6000, 1] } });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(shirt.ids["S"] ?? "");
  const id = await buyer.buy({ delivery: "post" });
  await shop.staff("orders.send", { id, tracking: "test" });
  await shop.staff("orders.report", { id, parcel: 1, state: "back" });
  const { revision, lines } = await shop.staff("orders.get", { order: id });
  await shop.staff("orders.inspect_return", {
    id,
    revision,
    once: "back",
    from: "carrier",
    parcel: 1,
    things: lines.map(({ id: line, quantity }) => ({ line, quantity, restock: true })),
  });
  const input = { id, for: { kind: "return", inspection: "back" } } as const;
  const verified = { staff: { ...mira, passedSecondStep: true } };
  const review = await shop.staff("orders.review_refund", input, verified);
  expect(review).toMatchObject({ amount: pounds(6395), credits: [] });
  await shop.staff(
    "orders.approve_refund",
    { ...input, seen: review.seen, once: "return" },
    verified,
  );
  await shop.settle();
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 6395 }]);
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toEqual([]);
});

it("keeps an even exchange of test merchandise out of sales and tax records", async () => {
  const shop = await openShop();
  shop.useAccount("test:pretend");
  await addDeliveries(shop);
  const shirts = await addProduct(shop, { sizes: { S: [12000, 1], L: [12000, 1] } });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(shirts.ids["S"] ?? "");
  const id = await buyer.buy({ delivery: "post" });
  await shop.staff("orders.send", { id, tracking: "out" });
  const { revision, lines, personId } = await shop.staff("orders.get", { order: id });
  assert.isNotNull(personId);
  const [first] = lines;
  assert.isDefined(first);
  const { id: inspection } = await shop.staff("orders.inspect_return", {
    id,
    revision,
    once: "size",
    from: "buyer",
    parcel: 1,
    things: [{ line: first.id, quantity: 1, restock: true }],
  });
  const change = { id, inspection, items: [{ line: first.id, variant: shirts.ids["L"] ?? "" }] };
  const { seen } = await shop.staff("orders.review_exchange", change);
  const next = await shop.staff("orders.exchange", { ...change, seen, once: "replacement" });
  await shop.settle();
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: next.id })).toEqual([]);
  expect(await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 })).toMatchObject({
    things: [],
    recent: [],
  });
  expect(await shop.staff("orders.history", { person: personId })).toMatchObject({
    orders: [],
    totals: [],
  });
});
