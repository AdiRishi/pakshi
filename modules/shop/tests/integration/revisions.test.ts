import { assert, expect, it } from "vitest";

import { addDeliveries, browserOf, stockOf } from "../buyer.ts";
import { clothingShop, shippedBeforeIncrease } from "../revised-order.ts";
import { day, mira, openShop, pounds, type Shop } from "../site.ts";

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
      expect.objectContaining({
        item: medium,
        itemName: "Field coat, M",
        location: "main",
        name: "North",
        units: 1,
      }),
      expect.objectContaining({
        item: large,
        itemName: "Field coat, L",
        location: "main",
        name: "North",
        units: -1,
      }),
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

it("rejects a batch for a revised coat until the new size is on the slip", async () => {
  const { shop, place } = await clothingShop();
  const { id, get, change } = await place("sophie");
  const print = () => shop.staff("orders.slips", { orders: [id] });
  expect(await print()).toMatchObject([{ things: [{ options: { Size: "M" } }] }]);
  await shop.staff("orders.apply_revision", await review(shop, change));
  const send = {
    id,
    revision: (await get()).revision,
    items: [{ line: change.line, quantity: 1, of: 1 }],
    checkSlip: true,
    once: "coat",
    tracking: "COAT",
  };
  await expect(shop.staff("orders.send", send)).rejects.toThrow(/slip/u);
  expect(await print()).toMatchObject([{ things: [{ options: { Size: "L" } }] }]);
  await shop.staff("orders.send", send);
  expect((await get()).status).toBe("sent");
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

it("requires both order editing and payment access to read, review or apply revisions", async () => {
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

it("checks the seller's limit with the shipped rate and the reviewed replacement rate", async () => {
  const { shop, place, xl } = await clothingShop();
  const { issuer } = await shop.staff("taxes.places", {});
  const registration = {
    place: "GB",
    ratesOf: { country: "GB", region: "" },
    goodsUpTo: pounds(11400),
    taxNumber: null,
  };
  await shop.saveSeller({ collects: [registration] }, issuer);
  const { id, change, sent } = await place("sophie");
  const edit = { ...change, variant: xl };
  const rate = {
    country: "GB",
    region: "",
    kind: null,
    from: "2027-01-01",
    parts: [{ name: "VAT", percent: 12.5 }],
    cheaper: null,
  };
  await shop.staff("taxes.save_rate", rate);
  const stale = await review(shop, edit);
  await shop.staff("taxes.save_rate", {
    ...rate,
    cheaper: { upTo: pounds(500), parts: [{ name: "VAT", percent: 5 }] },
  });
  await expect(
    shop.staff("orders.apply_revision", { ...stale, buyerApproved: true }),
  ).rejects.toMatchObject({ code: "condition" });
  const current = await review(shop, edit);
  const { reviewed } = await shop.staff("orders.apply_revision", {
    ...current,
    buyerApproved: true,
  });
  expect(await shop.staff("taxes.of_order", { order: id, calculation: reviewed })).toMatchObject({
    calculator: { kind: "pakshi", goodsNet: 11400 },
    lines: [
      { line: sent.id, value: 6000, taxes: [{ ppm: 200000, amount: 1000 }] },
      { line: edit.line, value: 7200, taxes: [{ ppm: 125000, amount: 800 }] },
      { kind: "delivery" },
    ],
  });
  expect(await shop.staff("taxes.of_order", { order: id })).toMatchObject({
    calculator: { goodsNet: 10000 },
  });
});

it("keeps the coat and its balance when the replacement rate changes during payment closure", async () => {
  const { shop, buyer, id, change, get, coats } = await shippedBeforeIncrease();
  const link = (await buyer.order(id))?.toPay;
  assert.isOk(link);
  expect((await buyer.agree(link.url)).bank).not.toBeNull();
  const edit = { ...change, revision: (await get()).revision };
  const input = await review(shop, edit);
  shop.duringNextBankRequest(async () => {
    await shop.staff("taxes.save_rate", {
      country: "GB",
      region: "",
      kind: null,
      from: "2027-01-01",
      parts: [{ name: "VAT", percent: 20 }],
      cheaper: null,
    });
  });
  await expect(
    shop.staff("orders.apply_revision", { ...input, buyerApproved: true }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await get()).toMatchObject({
    total: pounds(13800),
    funding: { due: pounds(1800) },
    things: [{ options: { Size: "XL" } }],
  });
  expect((await stockOf(shop, coats.id))(edit.variant)).toEqual({ stock: 1, held: 0, toSend: 0 });
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 12000 }]);
  expect((await shop.staff("orders.review_revision", edit)).after.source).toMatchObject({
    from: "2027-01-01",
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
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { kind: "invoice", gross: pounds(6000) },
    { kind: "credit_note", corrects: ["INV-0001"], gross: pounds(6000) },
    { kind: "invoice", gross: pounds(7800) },
    { kind: "credit_note", corrects: ["INV-0002"], gross: pounds(7800) },
  ]);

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

async function declinedUpgrade() {
  const order = await shippedBeforeIncrease();
  const { shop, id, sent, get, buyer, coats, change } = order;
  const verified = { staff: { ...mira, passedSecondStep: true } };
  await shop.staff(
    "orders.take_back_and_refund",
    {
      id,
      once: "shirt",
      from: "buyer",
      things: [{ line: sent.id, quantity: 1, restock: true }],
      amount: pounds(3000),
    },
    verified,
  );
  await shop.settle();
  const link = (await buyer.order(id))?.toPay;
  assert.isOk(link);
  expect(link.amount).toEqual(pounds(1800));
  const revert = async () => ({
    id,
    revision: (await get()).revision,
    line: change.line,
    variant: coats.ids["M"] ?? "",
  });
  return { ...order, verified, link, revert };
}

it("reverses only the unpaid coat upgrade after a shirt refund", async () => {
  const { shop, id, sent, get, buyer, coats, link, revert } = await declinedUpgrade();
  const { parcels, returns } = await get();
  await coats.changePrices({ M: 6600, XL: 7800 });
  const input = await revert();
  const { editable } = await shop.staff("orders.revisions", { id });
  expect(editable[0]?.variants.find((one) => one.variant === input.variant)?.price).toBe(6000);
  await expect(
    shop.staff("orders.review_revision", { ...input, variant: coats.ids["L"] ?? "" }),
  ).rejects.toMatchObject({ code: "condition" });
  const review = await shop.staff("orders.review_revision", input);
  expect(review).toMatchObject({
    before: { value: 7800, total: 13800, tax: 2300 },
    after: { value: 6000, total: 12000, tax: 2000 },
    difference: -1800,
    taxDifference: -300,
    due: 0,
    credit: 0,
    requiresApproval: true,
  });
  const apply = (buyerApproved: boolean) =>
    shop.staff("orders.apply_revision", { ...input, reviewed: review.reviewed, buyerApproved });
  await expect(apply(false)).rejects.toMatchObject({ code: "condition" });
  await apply(true);
  await expect(apply(true)).rejects.toMatchObject({ code: "condition" });
  await shop.settle();
  expect((await buyer.agree(link.url)).bank).toBeNull();
  expect(await get()).toMatchObject({
    parcels,
    returns,
    isReleased: true,
    total: pounds(12000),
    tax: pounds(2000),
    lines: [
      { id: sent.id, withBuyer: 1, returned: 1 },
      { id: input.line, variant: input.variant, toSend: 1 },
    ],
    funding: { due: pounds(0), credit: pounds(0), retained: pounds(9000) },
  });
  const stock = await stockOf(shop, coats.id);
  expect(stock(input.variant)).toMatchObject({ stock: 1, toSend: 1 });
  expect(stock(coats.ids["XL"])).toMatchObject({ stock: 1, toSend: 0 });
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { kind: "invoice", gross: pounds(12000), net: pounds(10000) },
    { kind: "credit_note", gross: pounds(6000), net: pounds(5000) },
    { kind: "invoice", gross: pounds(7800), net: pounds(6500) },
    { kind: "credit_note", gross: pounds(3000), net: pounds(2500) },
    { kind: "credit_note", gross: pounds(7800), net: pounds(6500) },
    { kind: "invoice", gross: pounds(6000), net: pounds(5000) },
  ]);
  await shop.staff("orders.send", { id, tracking: "COAT" });
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 12000 }]);
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 3000 }]);
});

it.each([
  ["adult", "child"],
  ["child", "adult"],
])(
  "refuses to switch sizes from %s to %s when the goodwill credit has different tax",
  async (from, to) => {
    const shop = await openShop();
    await addDeliveries(shop);
    const { id: product } = await shop.publishProduct(
      {},
      {
        title: "Shoes",
        variants: [
          { id: "adult", options: [{ name: "Size", value: "4" }], price: pounds(3000) },
          {
            id: "child",
            options: [{ name: "Size", value: "3" }],
            price: pounds(3000),
            taxClass: "childrens_clothes",
          },
        ],
      },
    );
    await shop.staff("stock.count", {
      once: "shoes",
      changes: ["adult", "child"].map((variant) => ({
        product,
        variant,
        revision: 0,
        from: 0,
        to: 5,
      })),
    });
    const buyer = browserOf(shop, "sophie");
    await buyer.add(from);
    const id = await buyer.buy({ delivery: "collect" });
    const { payment, lines } = await shop.staff("orders.get", { order: id });
    assert.isNotNull(payment);
    const verified = { staff: { ...mira, passedSecondStep: true } };
    const gift = { id, for: { kind: "goodwill", payment, amount: pounds(500) } } as const;
    const { seen } = await shop.staff("orders.review_refund", gift, verified);
    await shop.staff("orders.approve_refund", { ...gift, seen, once: "goodwill" }, verified);
    await shop.settle();

    const { revision } = await shop.staff("orders.revisions", { id });
    await expect(
      review(shop, { id, revision, line: lines[0]!.id, variant: to }),
    ).rejects.toMatchObject({
      code: "condition",
    });
    expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
      { kind: "invoice", gross: pounds(3000) },
      { kind: "credit_note", gross: pounds(500) },
    ]);
  },
);

it("preserves the goodwill already credited on the coat when the upgrade is reversed", async () => {
  const { shop, id, get, payment, verified, revert } = await declinedUpgrade();
  assert.isNotNull(payment);
  const gift = { id, for: { kind: "goodwill", payment, amount: pounds(600) } } as const;
  const { seen } = await shop.staff("orders.review_refund", gift, verified);
  await shop.staff("orders.approve_refund", { ...gift, seen, once: "goodwill" }, verified);
  await shop.settle();
  const previous = await shop.staff("orders.refunds", { id });
  const edit = await review(shop, await revert());
  await shop.staff("orders.apply_revision", { ...edit, buyerApproved: true });
  await shop.settle();
  expect(await shop.staff("orders.refunds", { id })).toEqual(previous);
  expect((await get()).funding).toMatchObject({
    due: pounds(0),
    credit: pounds(0),
    retained: pounds(8400),
  });
  expect(
    (await shop.staff("invoices.about", { source: "shop", sourceId: id })).slice(-3),
  ).toMatchObject([
    { kind: "credit_note", gross: pounds(600), net: pounds(500) },
    { kind: "credit_note", gross: pounds(7200), net: pounds(6000) },
    { kind: "invoice", gross: pounds(5400), net: pounds(4500) },
  ]);
  await shop.staff("orders.send", { id, tracking: "COAT" });
  await shop.staff(
    "orders.take_back_and_refund",
    {
      id,
      once: "coat",
      from: "buyer",
      things: [{ line: edit.line, quantity: 1, restock: true }],
      amount: pounds(5400),
    },
    verified,
  );
  await shop.settle();
  expect(await shop.refunds()).toMatchObject([
    { minorUnits: 3000 },
    { minorUnits: 600 },
    { minorUnits: 5400 },
  ]);
});

it("keeps the upgraded coat when its balance payment is uncertain or already confirmed", async () => {
  const { shop, id, get, buyer, link, revert } = await declinedUpgrade();
  const edit = await review(shop, await revert());
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await shop.bankAnswers(false);
  await expect(
    shop.staff("orders.apply_revision", { ...edit, buyerApproved: true }),
  ).rejects.toMatchObject({ code: "condition" });
  expect((await get()).funding).toMatchObject({ checking: pounds(1800) });
  expect((await shop.staff("orders.revisions", { id })).history).toHaveLength(1);
  await shop.bankAnswers(true);
  await buyer.comeBack(link.url);
  await expect(shop.staff("orders.review_revision", await revert())).rejects.toMatchObject({
    code: "condition",
  });
  expect(await get()).toMatchObject({
    total: pounds(13800),
    isReleased: true,
    funding: { due: pounds(0), retained: pounds(10800) },
  });
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 3000 }]);
});

it("blocks a same-price coat change while the payment is disputed", async () => {
  const { shop, place } = await clothingShop();
  const { change, get } = await place("sophie");
  const approved = await review(shop, change);
  const [payment] = await shop.paymentsAtBank();
  assert.isDefined(payment);
  await shop.dispute(payment.reference, 500);
  await shop.compareWithBank();
  const { revision, funding } = await get();
  expect(funding?.held).toBe(true);
  await expect(review(shop, { ...change, revision })).rejects.toMatchObject({ code: "condition" });
  await expect(shop.staff("orders.apply_revision", approved)).rejects.toMatchObject({
    code: "condition",
  });
  const [dispute] = await shop.refunds();
  assert.isDefined(dispute);
  await shop.decide(dispute.id, "won");
  await shop.compareWithBank();
  const current = await review(shop, { ...change, revision: (await get()).revision });
  await shop.staff("orders.apply_revision", current);
  expect((await get()).lines).toContainEqual(
    expect.objectContaining({ id: change.line, variant: change.variant }),
  );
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
