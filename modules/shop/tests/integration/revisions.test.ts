import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, browserOf, stockOf } from "../buyer.ts";
import { day, mira, openShop, pounds, type Shop } from "../site.ts";

async function clothingShop() {
  const shop = await openShop();
  await addDeliveries(shop);
  const shirts = await addProduct(shop, {
    title: "Oxford shirt",
    sizes: { M: [3000, 4], L: [3000, 2] },
  });
  const coats = await addProduct(shop, {
    title: "Field coat",
    sizes: { M: [6000, 2], L: [6000, 1], XL: [7200, 1] },
  });
  const shirt = shirts.ids["M"];
  const medium = coats.ids["M"];
  const large = coats.ids["L"];
  const xl = coats.ids["XL"];
  assert.isDefined(shirt);
  assert.isDefined(medium);
  assert.isDefined(large);
  assert.isDefined(xl);

  const place = async (guest: string) => {
    const buyer = browserOf(shop, guest);
    await buyer.add(shirt, 2);
    await buyer.add(medium);
    const id = await buyer.buy({ delivery: "post" });
    const balance = (await buyer.order(id))?.toPay;
    if (balance) {
      const { bank } = await buyer.agree(balance.url);
      assert.isNotNull(bank);
      await shop.pay(bank);
      await buyer.comeBack(balance.url);
    }
    const get = () => shop.staff("orders.get", { order: id });
    const { lines, payment } = await get();
    const sent = lines.find((line) => line.variant === shirt);
    const coat = lines.find((line) => line.variant === medium);
    assert.isDefined(sent);
    assert.isDefined(coat);
    await shop.staff("orders.send", {
      id,
      items: [{ line: sent.id, quantity: 2 }],
      tracking: "SHIRTS",
    });
    await shop.settle();
    const { revision } = await get();
    const change = { id, revision, line: coat.id, variant: large };
    return { id, buyer, payment, get, change, sent };
  };
  return { shop, shirts, coats, medium, large, xl, place };
}

async function review(
  shop: Shop,
  change: { id: string; revision: number; line: string; variant: string },
) {
  const { reviewed } = await shop.staff("orders.review_revision", change);
  return { ...change, reviewed, buyerApproved: false };
}

it("changes only the outstanding coat, keeps the accepted sale and sends the new size", async () => {
  const { shop, shirts, coats, medium, large, place } = await clothingShop();
  await shop.staff("stock.save_location", {
    id: "main",
    name: "North",
    active: true,
    address: null,
    instructions: null,
    pickup: false,
    revision: 1,
  });
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  const { id, get, change, buyer, payment, sent } = await place("sophie");
  const quote = await shop.staff("pricing.quote", { order: id });
  const tax = await shop.staff("taxes.of_order", { order: id });
  const { parcels, funding } = await get();
  assert.isNotNull(funding);
  expect(funding.payments).toMatchObject([
    { purpose: "deposit", amount: pounds(3000) },
    { purpose: "balance", amount: pounds(9000) },
  ]);
  await shirts.changePrices({ M: 4800 });
  const { editable } = await shop.staff("orders.revisions", { id });
  expect(editable).toMatchObject([
    {
      line: change.line,
      variants: expect.arrayContaining([
        expect.objectContaining({ variant: large, options: { Size: "L" } }),
      ]),
    },
  ]);
  await expect(
    shop.staff("orders.review_revision", {
      ...change,
      line: sent.id,
      variant: shirts.ids["L"] ?? "",
    }),
  ).rejects.toMatchObject({ code: "condition" });

  const terms = await shop.staff("orders.review_revision", change);
  expect(terms).toMatchObject({
    number: 2,
    difference: 0,
    due: 0,
    credit: 0,
    requiresApproval: false,
    notifyBuyer: true,
    before: { variant: medium, price: 6000, total: 12000, tax: 2000 },
    after: { variant: large, price: 6000, total: 12000, tax: 2000 },
  });
  expect(terms.stock).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ item: medium, location: "main", name: "North", units: 1 }),
      expect.objectContaining({ item: large, location: "main", name: "North", units: -1 }),
    ]),
  );
  const input = { ...change, reviewed: terms.reviewed, buyerApproved: false };
  await shop.staff("orders.apply_revision", input);
  await expect(shop.staff("orders.apply_revision", input)).rejects.toMatchObject({
    code: "condition",
  });
  await shop.settle();
  expect(await get()).toMatchObject({
    status: "part_sent",
    funding,
    payment,
    paid: pounds(12000),
    tax: pounds(2000),
    total: pounds(12000),
    parcels,
    things: [{ title: "Field coat", options: { Size: "L" }, quantity: 1 }],
  });
  expect((await get()).lines.find((line) => line.id === sent.id)).toMatchObject({
    price: pounds(3000),
    toSend: 0,
  });
  expect(await shop.staff("pricing.quote", { order: id })).toEqual(quote);
  expect(await shop.staff("taxes.of_order", { order: id })).toEqual(tax);
  expect((await shop.staff("orders.revisions", { id })).history).toMatchObject([
    { ...terms, by: "Mira", buyerApproved: false },
  ]);
  const stock = await stockOf(shop, coats.id);
  expect(stock(medium)).toMatchObject({ stock: 2, toSend: 0 });
  expect(stock(large)).toMatchObject({ stock: 0, toSend: 1 });
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 3000 }, { minorUnits: 9000 }]);
  expect(shop.emails.at(-1)?.text).toContain("Field coat");
  expect((await buyer.order(id))?.toCome).toMatchObject([{ options: { Size: "L" } }]);
  await shop.staff("orders.send", { id, tracking: "COAT" });
  expect((await buyer.order(id))?.parcels).toMatchObject([
    { tracking: "SHIRTS", things: [{ quantity: 2 }] },
    { tracking: "COAT", things: [{ quantity: 1, options: { Size: "L" } }] },
  ]);
});

it("gives the last large coat to only one reviewed order and preserves the other commitment", async () => {
  const { shop, coats, medium, large, place } = await clothingShop();
  const first = await place("sophie");
  const second = await place("jamie");
  const a = await review(shop, first.change);
  const b = await review(shop, second.change);
  await shop.staff("orders.apply_revision", a);
  await expect(shop.staff("orders.apply_revision", b)).rejects.toMatchObject({ code: "full" });
  const stock = await stockOf(shop, coats.id);
  expect(stock(medium)).toMatchObject({ stock: 1, toSend: 1 });
  expect(stock(large)).toMatchObject({ stock: 0, toSend: 1 });
  expect((await second.get()).things).toMatchObject([{ options: { Size: "M" } }]);
  expect((await shop.staff("orders.revisions", { id: second.id })).history).toEqual([]);
});

it("keeps prices and revision controls out of a packer's order reads", async () => {
  const { shop, place } = await clothingShop();
  const { id, change } = await place("sophie");
  const approved = await review(shop, change);
  for (const permissions of [
    ["orders.read", "orders.fulfil"],
    ["orders.edit"],
    ["payments.read"],
  ] as const) {
    const caller = { staff: { ...mira, permissions } };
    await expect(shop.staff("orders.review_revision", change, caller)).rejects.toMatchObject({
      code: "not_allowed",
    });
    await expect(shop.staff("orders.apply_revision", approved, caller)).rejects.toMatchObject({
      code: "not_allowed",
    });
    await expect(shop.staff("orders.revisions", { id }, caller)).rejects.toMatchObject({
      code: "not_allowed",
    });
  }
});

it("refuses a reviewed edit after a colleague corrects the shipped parcel", async () => {
  const { shop, place } = await clothingShop();
  const { id, get, change } = await place("sophie");
  const reviewed = await review(shop, change);
  const [parcel] = (await get()).parcels;
  assert.isDefined(parcel);
  await shop.staff("orders.correct_tracking", {
    id,
    parcel: parcel.id,
    tracking: "CORRECTED",
    tellBuyer: false,
  });
  await expect(shop.staff("orders.apply_revision", reviewed)).rejects.toMatchObject({
    code: "condition",
  });
  expect(await get()).toMatchObject({
    things: [{ options: { Size: "M" } }],
    parcels: [{ tracking: "CORRECTED" }],
  });
});

it("binds approval to the quoted price and collects only the increase when the buyer pays", async () => {
  const { shop, coats, xl, place } = await clothingShop();
  const { id, buyer, change, get } = await place("sophie");
  const edit = { ...change, variant: xl };
  const initial = await review(shop, edit);
  const originalTax = await shop.staff("taxes.of_order", { order: id });
  const originalQuote = await shop.staff("pricing.quote", { order: id });
  await coats.changePrices({ XL: 7800 });
  await expect(
    shop.staff("orders.apply_revision", { ...initial, buyerApproved: true }),
  ).rejects.toMatchObject({ code: "condition" });
  const terms = await shop.staff("orders.review_revision", edit);
  expect(terms).toMatchObject({
    before: { total: 12000, tax: 2000 },
    after: { total: 13800, tax: 2300 },
    difference: 1800,
    taxDifference: 300,
    due: 1800,
    credit: 0,
    requiresApproval: true,
  });
  const input = { ...edit, reviewed: terms.reviewed, buyerApproved: false };
  await expect(shop.staff("orders.apply_revision", input)).rejects.toMatchObject({
    code: "condition",
  });
  expect((await get()).total).toEqual(pounds(12000));
  await shop.staff("orders.apply_revision", { ...input, buyerApproved: true });
  await shop.settle();
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 12000 }]);
  expect(await shop.staff("pricing.quote", { order: id })).toEqual(originalQuote);
  expect(await shop.staff("taxes.of_order", { order: id })).toEqual(originalTax);
  const bills = await shop.staff("invoices.about", { source: "shop", sourceId: id });
  const documents = await Promise.all(
    bills.map(async ({ id }) => (await shop.staff("invoices.get", { id })).document),
  );
  expect(documents).toMatchObject([
    { kind: "invoice", gross: 12000, net: 10000 },
    { kind: "credit_note", gross: 6000, net: 5000, lines: [{ source: edit.line, detail: "M" }] },
    { kind: "invoice", gross: 7800, net: 6500, lines: [{ source: edit.line, detail: "XL" }] },
  ]);
  await expect(shop.staff("orders.send", { id, tracking: "TOO-EARLY" })).rejects.toMatchObject({
    code: "condition",
  });
  const link = (await buyer.order(id))?.toPay;
  assert.isOk(link);
  expect(link.amount).toEqual(pounds(1800));
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(link.url);
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 12000 }, { minorUnits: 1800 }]);
  expect(await get()).toMatchObject({
    total: pounds(13800),
    paid: pounds(13800),
    tax: pounds(2300),
  });
  await shop.staff("orders.send", { id, tracking: "COAT" });
});

it("leaves a price reduction as a visible credit without sending a refund", async () => {
  const { shop, coats, place } = await clothingShop();
  const { id, buyer, change } = await place("sophie");
  await coats.changePrices({ L: 4800 });
  const reviewed = await review(shop, change);
  const saved = await shop.staff("orders.apply_revision", { ...reviewed, buyerApproved: true });
  expect(saved).toMatchObject({
    difference: -1200,
    taxDifference: -200,
    due: 0,
    credit: 1200,
    after: { total: 10800, tax: 1800 },
  });
  await shop.settle();
  expect(await buyer.order(id)).toMatchObject({
    paid: pounds(12000),
    credit: pounds(1200),
    toPay: null,
  });
  expect((await shop.staff("orders.funding", { id })).payments).toMatchObject([
    {
      allocations: expect.arrayContaining([
        { line: null, amount: pounds(1200) },
        { line: change.line, amount: pounds(4800) },
      ]),
    },
  ]);
  expect(await shop.refunds()).toEqual([]);
});

it("rolls back the stock swap, invoice and history when the balance is below the bank minimum", async () => {
  const { shop, coats, medium, large, place } = await clothingShop();
  const { id, change, get } = await place("sophie");
  await coats.changePrices({ L: 6001 });
  const edit = await review(shop, change);
  await expect(
    shop.staff("orders.apply_revision", { ...edit, buyerApproved: true }),
  ).rejects.toMatchObject({ code: "invalid" });
  await shop.settle();
  expect((await get()).revision).toBe(change.revision);
  expect((await shop.staff("orders.revisions", { id })).history).toEqual([]);
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toHaveLength(1);
  const stock = await stockOf(shop, coats.id);
  expect(stock(medium)).toMatchObject({ stock: 1, toSend: 1 });
  expect(stock(large)).toMatchObject({ stock: 1, toSend: 0 });
});

it("respects a new hold and reuses the original commitment when sizes share an item", async () => {
  const { shop, medium, large, place } = await clothingShop();
  const { change, get } = await place("sophie");
  const edit = await review(shop, change);
  await shop.staff("stock.reserve", {
    id: "another-order",
    until: shop.now() + 60_000,
    lines: [{ variant: large, units: 1 }],
  });
  await expect(shop.staff("orders.apply_revision", edit)).rejects.toMatchObject({ code: "full" });

  await shop.staff("stock.set_components", {
    variant: large,
    revision: 0,
    components: [{ item: medium, units: 1 }],
  });
  await expect(shop.staff("orders.apply_revision", edit)).rejects.toMatchObject({
    code: "condition",
  });
  const updated = await review(shop, change);
  const saved = await shop.staff("orders.apply_revision", updated);
  expect(saved.stock).toEqual([]);
  expect((await get()).things).toMatchObject([{ options: { Size: "L" } }]);
  expect(await shop.staff("stock.item", { item: medium })).toMatchObject({ free: 1, promised: 1 });
  expect(await shop.staff("stock.item", { item: large })).toMatchObject({
    free: 1,
    held: 1,
    promised: 0,
  });
});

it("clears abandoned carts but retains the refunded sale and its cancelled £18 revision", async () => {
  const { shop, medium, xl, coats } = await clothingShop();
  await coats.changePrices({ XL: 7800 });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(medium);
  const id = await buyer.buy({ delivery: "collect" });
  const get = () => shop.staff("orders.get", { order: id });
  const { revision, lines } = await get();
  const change = await review(shop, { id, revision, line: lines[0]?.id ?? "", variant: xl });
  await shop.staff("orders.apply_revision", { ...change, buyerApproved: true });
  expect((await buyer.order(id))?.toPay?.amount).toEqual(pounds(1800));
  await shop.staff("orders.cancel", { id });
  await shop.settle();

  const other = browserOf(shop, "other");
  await other.add(medium);
  const checkout = await other.checkout();
  await shop.advance(40 * day);
  await shop.runJob("shop.tidy", {});
  expect((await other.cart()).lines).toEqual([]);
  expect((await other.get(checkout)).status).toBe(404);
  expect(await get()).toMatchObject({
    status: "cancelled",
    paid: pounds(6000),
    refunded: pounds(6000),
    funding: {
      payments: [
        { amount: pounds(6000), refunded: pounds(6000) },
        { amount: pounds(1800), state: "closed" },
      ],
    },
  });
  expect((await shop.staff("orders.revisions", { id })).history).toMatchObject([
    { difference: 1800 },
  ]);
});

it("keeps the coat credit on its balance receipt and reserves it once during a refund", async () => {
  const { shop, coats, place } = await clothingShop();
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  const { id, buyer, change, get } = await place("sophie");
  await coats.changePrices({ L: 4800 });
  const edit = await review(shop, change);
  await shop.staff("orders.apply_revision", { ...edit, buyerApproved: true });
  const funding = () => shop.staff("orders.funding", { id });
  const [deposit, balance] = (await funding()).payments;
  assert.isDefined(deposit);
  assert.isDefined(balance);
  const request = async (payment: string, once: string, amount: number) => {
    const { left, seen } = await shop.staff("money.prepare_refund", { payment, left: null });
    return { payment, once, left, seen, keep: true, amount: pounds(amount) };
  };
  await shop.staff("money.refund", await request(deposit.id, "other-payment", 500));
  await shop.settle();
  expect((await buyer.order(id))?.credit).toEqual(pounds(1200));
  expect(await funding()).toMatchObject({
    credit: pounds(1200),
    payments: [
      { id: deposit.id, credit: pounds(0) },
      { id: balance.id, credit: pounds(1200) },
    ],
  });
  const refund = await request(balance.id, "coat-credit", 1200);
  await shop.staff("money.refund", refund);
  expect((await get()).funding).toMatchObject({
    credit: pounds(0),
    payments: [{}, { goingBack: pounds(1200) }],
  });
  await shop.staff("money.refund", refund);
  await shop.settle();
  expect(await buyer.order(id)).toMatchObject({ credit: pounds(0), refunded: pounds(1700) });
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 500 }, { minorUnits: 1200 }]);
});
