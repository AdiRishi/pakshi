import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, browserOf, setDelivery } from "../buyer.ts";
import { shippedBeforeIncrease } from "../revised-order.ts";
import { mira, openShop, pounds } from "../site.ts";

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

it("keeps the original sale refundable when a revised balance opens under test keys", async () => {
  const { shop, buyer, id, payment } = await shippedBeforeIncrease();
  assert.isNotNull(payment);
  const link = (await buyer.order(id))?.toPay;
  assert.isOk(link);
  shop.useAccount("test:pretend");
  const blocked = await buyer.agree(link.url);
  expect(blocked.bank).toBeNull();
  expect(blocked.next.text).toContain("on hold");
  const sales = () => shop.staff("shop.sales", { from: 0, until: shop.now() + 1 });
  expect(await sales()).toMatchObject({
    total: pounds(12000),
    invoiced: pounds(19800),
    credited: pounds(6000),
  });
  shop.useAccount("another");
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(link.url);
  shop.useAccount("pretend");
  const input = { id, for: { kind: "goodwill", payment, amount: pounds(1200) } } as const;
  const manager = { staff: { ...mira, passedSecondStep: true } };
  const { seen } = await shop.staff("orders.review_refund", input, manager);
  await shop.staff("orders.approve_refund", { ...input, seen, once: "goodwill" }, manager);
  await shop.settle();
  expect(await sales()).toMatchObject({
    orders: 1,
    total: pounds(13800),
    refunded: pounds(1200),
    credited: pounds(7200),
    tax: pounds(2100),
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

async function exchangeTestPurchase(price: number) {
  const shop = await openShop();
  shop.useAccount("test:pretend");
  await addDeliveries(shop);
  const shirts = await addProduct(shop, { sizes: { S: [12000, 1], L: [price, 1] } });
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
  return { shop, buyer, next, personId };
}

it("keeps an even exchange of test merchandise out of sales and tax records", async () => {
  const { shop, next, personId } = await exchangeTestPurchase(12000);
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

it("refuses both manual and live payment for an upgrade of test merchandise", async () => {
  const { shop, buyer, next } = await exchangeTestPurchase(13200);
  const { payment } = await shop.staff("orders.get", { order: next.id });
  assert.isNotNull(payment);
  const link = (await buyer.order(next.id))?.toPay;
  assert.isOk(link);
  shop.useAccount("pretend");
  await expect(
    shop.staff("money.record", { payment, way: "transfer", day: "2027-03-10", buyer: null }),
  ).rejects.toMatchObject({ code: "condition" });
  expect((await buyer.agree(link.url)).bank).toBeNull();
  expect((await buyer.order(next.id))?.due).toEqual(pounds(1200));
  shop.useAccount("test:second");
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(link.url);
  expect((await buyer.order(next.id))?.due).toEqual(pounds(0));
  expect(await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 })).toMatchObject({
    orders: 0,
    total: pounds(0),
  });
});

async function siblingUpgrades() {
  const shop = await openShop();
  await setDelivery(shop, {
    id: "post",
    name: { "en-GB": "Free delivery" },
    help: {},
    goesTo: ["GB"],
    notTo: [],
    collects: false,
    notFor: [],
    price: { by: "order", price: pounds(0) },
    freeFrom: null,
  });
  const { ids } = await addProduct(shop, { sizes: { S: [0, 2], M: [600, 2] } });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(ids["S"] ?? "", 2);
  const id = await buyer.buy({ delivery: "post" });
  await shop.staff("orders.send", { id, tracking: "out" });
  async function upgrade(once: string) {
    const {
      revision,
      lines: [first],
    } = await shop.staff("orders.get", { order: id });
    assert.isDefined(first);
    const { id: inspection } = await shop.staff("orders.inspect_return", {
      id,
      revision,
      once,
      from: "buyer",
      parcel: 1,
      things: [{ line: first.id, quantity: 1, restock: true }],
    });
    const change = { id, inspection, items: [{ line: first.id, variant: ids["M"] ?? "" }] };
    const { seen } = await shop.staff("orders.review_exchange", change);
    const next = await shop.staff("orders.exchange", { ...change, seen, once });
    const link = (await buyer.order(next.id))?.toPay;
    assert.isOk(link);
    return link.url;
  }
  const first = await upgrade("first");
  const second = await upgrade("second");
  return { shop, buyer, first, second };
}

it("holds a second exchange while a different account mode can still collect the first", async () => {
  const { shop, buyer, first, second } = await siblingUpgrades();
  shop.useAccount("test:pretend");
  let simultaneous: string | null | undefined;
  shop.duringNextBankRequest(async () => {
    shop.useAccount("pretend");
    simultaneous = (await buyer.agree(second)).bank;
    shop.useAccount("test:pretend");
  });
  const { bank } = await buyer.agree(first);
  assert.isNotNull(bank);
  expect(simultaneous).toBeNull();
  await shop.pay(bank);
  await shop.bankAnswers(false);
  await buyer.comeBack(first);
  shop.useAccount("pretend");
  expect((await buyer.agree(second)).bank).toBeNull();
  await shop.bankAnswers(true);
  shop.useAccount("test:pretend");
  await buyer.comeBack(first);
  const retry = await buyer.agree(second);
  assert.isNotNull(retry.bank);
  await shop.pay(retry.bank);
  await buyer.comeBack(second);
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 600 }, { minorUnits: 600 }]);
});

it.each([
  { late: "test:pretend", current: "pretend", sales: 600 },
  { late: "pretend", current: "test:pretend", sales: 0 },
])(
  "holds money from an expired $late checkout after a $current payment",
  async ({ late, current, sales }) => {
    const { shop, buyer, first, second } = await siblingUpgrades();
    shop.useAccount(late);
    const expired = await buyer.agree(first);
    assert.isNotNull(expired.bank);
    await shop.advance(36 * 60_000);
    await buyer.comeBack(first);
    shop.useAccount(current);
    const accepted = await buyer.agree(second);
    assert.isNotNull(accepted.bank);
    await shop.pay(accepted.bank);
    await buyer.comeBack(second);
    shop.useAccount(late);
    expect(await shop.pay(expired.bank)).toBe(true);
    await shop.compareWithBank();
    const held = (await shop.staff("money.alerts", {})).find((alert) => alert.isUncounted);
    assert.isOk(held?.payment);
    expect((await buyer.agree(first)).bank).toBeNull();
    await shop.staff(
      "money.give_back",
      { payment: held.payment },
      { staff: { ...mira, passedSecondStep: true } },
    );
    await shop.settle();
    expect((await shop.staff("money.alerts", {})).some((alert) => alert.isUncounted)).toBe(false);
    expect(await shop.refunds()).toMatchObject([{ minorUnits: 600 }]);
    expect(await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 })).toMatchObject({
      total: pounds(sales),
      refunded: pounds(0),
    });
  },
);

it("keeps every penny of exchanged goods after a part of them went back", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  // What all pieces of the exchange are worth, how many there were, how many are gone, and what is left.
  const cases = {
    A: [9_007_199_254_730_000, 10_000, 5000, 4_503_599_627_365_000],
    B: [1_000_000_000_000_000, 10_000, 9224, 77_600_000_000_000],
    C: [Number.MAX_SAFE_INTEGER, 10_000, 9999, 900_719_925_474],
    D: [Number.MAX_SAFE_INTEGER, 9999, 0, Number.MAX_SAFE_INTEGER],
    // Half a penny goes with what is gone, so 2 of these 5 are left, and nothing of 1.
    E: [5, 2, 1, 2],
    F: [1, 4, 2, 0],
    G: [100, 3, 2, 33],
  } as const;
  const names = Object.keys(cases);
  const goods = await addProduct(shop, {
    sizes: Object.fromEntries(names.map((name) => [name, [1000, 2]])),
  });
  for (const sizes of [names, ["E"]]) {
    const buyer = browserOf(shop, `buyer of ${sizes.length}`);
    for (const size of sizes) await buyer.add(goods.ids[size] ?? "");
    await buyer.buy({ delivery: "post" });
  }
  // An exchange this large can't be paid at the bank of the tests.
  await shop.during(
    Effect.gen(function* () {
      const { sql } = yield* Database;
      for (const [name, [value, quantity, gone]] of Object.entries(cases))
        yield* sql`UPDATE shop_order_lines SET exchange_value = ${value}, quantity = ${quantity},
          cancelled = ${Math.floor(gone / 3)}, returned = ${gone - Math.floor(gone / 3)}
          WHERE variant = ${goods.ids[name] ?? ""}`;
    }),
  );
  const { things } = await shop.staff("shop.sales", { from: 0, until: shop.now() + 1 });
  // Size E is in both orders.
  const orders = (name: string) => (name === "E" ? 2 : 1);
  expect(
    Object.fromEntries(things.map(({ variant, quantity, total }) => [variant, [quantity, total]])),
  ).toEqual(
    Object.fromEntries(
      Object.entries(cases).map(([name, [, quantity, gone, left]]) => [
        goods.ids[name],
        [(quantity - gone) * orders(name), pounds(left * orders(name))],
      ]),
    ),
  );
});
