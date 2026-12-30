import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, browserOf } from "../buyer.ts";
import { openShop, pounds } from "../site.ts";
import { twoParcels } from "../split-order.ts";

async function depositOrder() {
  const shop = await openShop();
  await addDeliveries(shop);
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  const coats = await addProduct(shop, { sizes: { S: [12000, 2], M: [3000, 2], L: [13500, 2] } });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(coats.ids["S"] ?? "");
  const id = await buyer.buy({ delivery: "collect" });
  const link = (await buyer.order(id))?.toPay;
  assert.isOk(link);
  const {
    lines: [coat],
  } = await shop.staff("orders.get", { order: id });
  assert.isDefined(coat);
  const change = async (size: string) => {
    const { revision } = await shop.staff("orders.revisions", { id });
    const input = { id, revision, line: coat.id, variant: coats.ids[size] ?? "" };
    const { reviewed } = await shop.staff("orders.review_revision", input);
    await shop.staff("orders.apply_revision", { ...input, reviewed, buyerApproved: true });
    await shop.settle();
  };
  return { shop, id, buyer, change, link, line: coat.id };
}

it("charges nothing else when the paid deposit covers the revision", async () => {
  const { shop, id, buyer, change, link } = await depositOrder();
  await change("M");
  expect(await buyer.order(id)).toMatchObject({ status: "paid", toPay: null, due: pounds(0) });
  expect((await buyer.agree(link.url)).bank).toBeNull();
  expect(shop.heard.filter((e) => e.name === "order.paid")).toHaveLength(1);
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toHaveLength(1);
});

it("credits the first invoiced size when the order changed before payment", async () => {
  const { shop, id, change, line } = await depositOrder();
  const bills = () => shop.staff("invoices.about", { source: "shop", sourceId: id });
  expect(await bills()).toEqual([]);
  const original = await shop.staff("pricing.quote", { order: id });
  assert.isNotNull(original);
  await change("M");
  const restore = await shop.backUp();
  await restore();
  await shop.staff("taxes.save_rate", {
    country: "GB",
    region: "",
    kind: null,
    from: "2027-01-01",
    parts: [{ name: "VAT", percent: 8 }],
    cheaper: { upTo: pounds(1000), parts: [{ name: "VAT", percent: 5 }] },
  });
  await change("L");
  const { history } = await shop.staff("orders.revisions", { id });
  expect(history).toMatchObject([
    { number: 2, difference: -9000 },
    { number: 3, difference: 10500 },
  ]);
  const [medium, large] = history;
  assert.isDefined(medium);
  assert.isDefined(large);
  const documents = await Promise.all(
    (await bills()).map(async ({ id }) => (await shop.staff("invoices.get", { id })).document),
  );
  expect(documents).toMatchObject([
    {
      number: "INV-0001",
      kind: "invoice",
      gross: 3000,
      calculation: medium.reviewed,
      lines: [{ source: line, detail: "M", taxes: [{ amount: 500 }] }, { gross: 0 }],
    },
    {
      kind: "credit_note",
      corrects: [{ number: "INV-0001" }],
      gross: 3000,
      calculation: medium.reviewed,
      lines: [{ source: line, detail: "M", taxes: [{ amount: 500 }] }],
    },
    {
      kind: "invoice",
      gross: 13500,
      calculation: large.reviewed,
      lines: [
        {
          source: line,
          detail: "L",
          rateSource: {
            parts: [{ name: "VAT", ppm: 80000 }],
            cheaper: { upTo: 1000, currency: "GBP", parts: [{ name: "VAT", ppm: 50000 }] },
          },
          taxes: [{ amount: 1000 }],
        },
      ],
    },
  ]);
  expect(await shop.staff("pricing.quote", { order: id })).toEqual(original);
  expect(await shop.staff("taxes.of_order", { order: id })).toMatchObject({
    lines: [{ line, value: 12000, taxes: [{ amount: 2000 }] }, { kind: "delivery" }],
  });
  const read = (calculation: string) => shop.staff("taxes.of_order", { order: id, calculation });
  expect(await read(original.id)).toMatchObject({
    calculation: original.id,
    lines: [{ value: 12000 }, { kind: "delivery" }],
  });
  expect(await read(medium.reviewed)).toMatchObject({
    calculation: medium.reviewed,
    lines: [{ line, value: 3000, taxes: [{ amount: 500 }] }, { kind: "delivery" }],
  });
  expect(await read(large.reviewed)).toMatchObject({
    calculation: large.reviewed,
    lines: [
      {
        line,
        value: 13500,
        source: {
          parts: [{ ppm: 80000 }],
          cheaper: { upTo: 1000, currency: "GBP", parts: [{ ppm: 50000 }] },
        },
        taxes: [{ amount: 1000 }],
      },
      { kind: "delivery" },
    ],
  });
  await expect(read("unknown")).rejects.toMatchObject({ code: "not_found" });
});

it("replaces only an unpaid balance", async () => {
  const { shop, id, buyer, change, link } = await depositOrder();
  await change("L");
  expect((await buyer.agree(link.url)).bank).toBeNull();
  const next = (await buyer.order(id))?.toPay;
  assert.isOk(next);
  expect(next.amount).toEqual(pounds(10500));
  const { bank } = await buyer.agree(next.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(next.url);
  expect(await buyer.order(id)).toMatchObject({ status: "paid", paid: pounds(13500), toPay: null });
});

async function unpaidExchange(price: number) {
  const { shop, shirts, id: original, buyer, things, show } = await twoParcels();
  const [shirt] = things;
  assert.isDefined(shirt);
  const { id: inspection } = await shop.staff("orders.inspect_return", {
    id: original,
    revision: (await show()).revision,
    once: "shirt-inspection",
    from: "buyer",
    parcel: 1,
    things: [shirt],
  });
  await shirts.changePrices({ L: 4200, M: price });
  const variant = shirts.ids["L"];
  assert.isDefined(variant);
  const exchange = {
    id: original,
    inspection,
    items: [{ line: shirt.line, variant }],
  };
  const { seen } = await shop.staff("orders.review_exchange", exchange);
  const { id } = await shop.staff("orders.exchange", {
    ...exchange,
    seen,
    once: "shirt-exchange",
  });
  await shop.settle();
  const link = (await buyer.order(id))?.toPay;
  assert.isOk(link);
  expect(link.amount).toEqual(pounds(1200));
  const { lines, revision } = await shop.staff("orders.get", { order: id });
  const change = { id, revision, line: lines[0]?.id ?? "", variant: shirts.ids["M"] ?? "" };
  const { reviewed } = await shop.staff("orders.review_revision", change);
  const apply = () =>
    shop.staff("orders.apply_revision", { ...change, reviewed, buyerApproved: true });
  return { shop, buyer, id, link, apply, seen, variant, line: change.line };
}

it("keeps the accepted £12 exchange quote and VAT after a £24 revision", async () => {
  const { shop, id, buyer, apply, seen, variant, line } = await unpaidExchange(5400);
  const { reviewed } = await apply();
  expect(await shop.staff("taxes.of_order", { order: id, calculation: reviewed })).toMatchObject({
    lines: [
      { line, exchangeValue: 5400, value: 2400, discount: 3000, taxes: [{ amount: 400 }] },
      { kind: "delivery", value: 0 },
    ],
  });
  expect(await shop.staff("pricing.quote", { order: id })).toMatchObject({
    id: seen,
    lines: [{ variant, quantity: 1, price: pounds(4200), total: pounds(1200) }],
    total: pounds(1200),
  });
  expect(await shop.staff("taxes.of_order", { order: id })).toMatchObject({
    calculation: seen,
    currency: "GBP",
    lines: [
      {
        line,
        exchangeValue: 4200,
        value: 1200,
        discount: 3000,
        taxes: [{ name: "VAT", amount: 200 }],
      },
      { kind: "delivery", value: 0 },
    ],
  });
  expect(await buyer.order(id)).toMatchObject({ total: pounds(2400) });
});

it.each([
  { price: 5400, due: 2400 },
  { price: 3600, due: 600 },
])("keeps the exchange when the £12 difference changes to $due pence", async ({ price, due }) => {
  const { shop, buyer, id, link, apply } = await unpaidExchange(price);
  await apply();
  await shop.settle();
  await expect(apply()).rejects.toMatchObject({ code: "condition" });
  expect((await buyer.agree(link.url)).bank).toBeNull();
  const order = await buyer.order(id);
  expect(order).toMatchObject({ total: pounds(due), due: pounds(due) });
  await expect(shop.staff("orders.send", { id, tracking: null })).rejects.toMatchObject({
    code: "condition",
  });
  const next = order?.toPay;
  assert.isOk(next);
  expect(next.amount).toEqual(pounds(due));
  const { bank } = await buyer.agree(next.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(next.url);
  expect(await buyer.order(id)).toMatchObject({ status: "paid", paid: pounds(due), toPay: null });
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toHaveLength(1);
  await shop.staff("orders.send", { id, tracking: "EXCHANGE" });
  expect(await shop.refunds()).toEqual([]);
});

it("releases the exchange once when its £12 difference falls to zero", async () => {
  const { shop, buyer, id, link, apply } = await unpaidExchange(3000);
  await apply();
  await shop.settle();
  expect((await buyer.agree(link.url)).bank).toBeNull();
  expect(await buyer.order(id)).toMatchObject({
    status: "paid",
    total: pounds(0),
    paid: pounds(0),
    due: pounds(0),
    toPay: null,
  });
  await shop.staff("orders.send", { id, tracking: "EXCHANGE" });
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toHaveLength(1);
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 3000 }, { minorUnits: 9000 }]);
});

it("keeps the original exchange price when a payment is awaiting confirmation", async () => {
  const { shop, buyer, id, link, apply } = await unpaidExchange(5400);
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await shop.bankAnswers(false);
  await expect(apply()).rejects.toMatchObject({ code: "condition" });
  expect(await buyer.order(id)).toMatchObject({
    total: pounds(1200),
    checking: pounds(1200),
    toPay: null,
  });
  await shop.bankAnswers(true);
  await buyer.comeBack(link.url);
  expect(await buyer.order(id)).toMatchObject({ status: "paid", paid: pounds(1200), toPay: null });
  expect((await shop.staff("orders.revisions", { id })).history).toEqual([]);
});
