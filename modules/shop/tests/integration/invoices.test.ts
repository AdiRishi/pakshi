import { invoices } from "@repo/invoices/contract";
import { answerTo, ask } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { businessCheckout, destination, employee, employer } from "../business.ts";
import { addDeliveries, addProduct, allowCash, browserOf } from "../buyer.ts";
import { day, mira, openShop, pounds } from "../site.ts";
import { twoParcels } from "../split-order.ts";

it("bills the accepted seller and tax even when the registration changes before payment", async () => {
  const shop = await openShop({ seller: false });
  const registration = {
    place: "GB",
    ratesOf: { country: "GB", region: "" },
    goodsUpTo: pounds(13500),
    taxNumber: null,
  };
  const { id: issuer } = await shop.saveSeller({ collects: [registration] });
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1200, 4] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "");
  const paying = await asha.goToPay({ delivery: "collect" });
  await shop.saveSeller({ legalName: "Moor Trading Ltd", taxNumber: "", collects: [] }, issuer);
  assert.isNotNull(paying.bank);
  await shop.pay(paying.bank);
  const order = await asha.orderAt(await asha.comeBack(paying.url));
  expect(await shop.staff("invoices.issuer_history", { id: issuer })).toMatchObject([
    { collects: [registration] },
    { collects: [] },
  ]);
  const quote = await shop.staff("pricing.quote", { order });
  assert.isNotNull(quote);
  expect(await shop.staff("taxes.of_order", { order })).toMatchObject({
    calculation: quote.id,
    calculator: { kind: "pakshi", goodsNet: 1000 },
    payBy: "online",
    registration,
  });
  const { lines, payment } = await shop.staff("orders.get", { order });
  const [invoice] = await shop.staff("invoices.about", { source: "shop", sourceId: order });
  assert.isDefined(invoice);
  expect(await shop.staff("invoices.get", { id: invoice.id })).toMatchObject({
    issuerId: issuer,
    isReady: true,
    sourceId: order,
    document: {
      number: "INV-0001",
      calculation: quote.id,
      buyer: { kind: "individual" },
      payment,
      seller: { legalName: "Moor & Loom Ltd", taxNumber: "GB123456789" },
      taxOn: "2027-03-10",
      registration,
      net: 1000,
      gross: 1200,
      lines: [
        {
          source: lines[0]?.id,
          quantity: 1,
          rateSource: { country: "GB", parts: [{ name: "VAT", ppm: 200000 }] },
          taxes: [{ name: "VAT", rate: 200000, amount: 200, taxable: 1000 }],
        },
        { gross: 0 },
      ],
    },
  });
  expect((await asha.order(order))?.documents).toMatchObject([
    { number: "INV-0001", url: invoice.url },
  ]);
  await asha.add(jumper.ids["S"] ?? "");
  const second = await asha.buy({ delivery: "collect" });
  const [next] = await shop.staff("invoices.about", { source: "shop", sourceId: second });
  assert.isDefined(next);
  expect((await shop.staff("invoices.get", { id: next.id })).document).toMatchObject({
    number: "INV-0002",
    seller: { legalName: "Moor Trading Ltd", taxNumber: "" },
    registration: null,
    taxes: [],
    net: 1200,
    gross: 1200,
  });
});

it("issues a cash order before collection with the rounded goods, delivery and fee", async () => {
  const shop = await openShop({ seller: false });
  const registration = {
    place: "GB",
    ratesOf: { country: "GB", region: "" },
    goodsUpTo: pounds(2504),
    taxNumber: null,
  };
  await shop.saveSeller({ collects: [registration] });
  await addDeliveries(shop);
  await allowCash(shop, { fee: 200 });
  const jumper = await addProduct(shop, { sizes: { S: [1033, 9] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "", 3);
  const order = await asha.orderWithCash();
  const page = await asha.order(order);
  expect(page?.status).toBe("placed");
  const quote = await shop.staff("pricing.quote", { order });
  assert.isNotNull(quote);
  expect(quote).toMatchObject({
    lines: [{ quantity: 3, price: pounds(1033), total: pounds(3005) }],
    delivery: pounds(395),
    fee: pounds(200),
    total: pounds(3600),
  });
  const [invoice] = await shop.staff("invoices.about", { source: "shop", sourceId: order });
  assert.isDefined(invoice);
  expect((await shop.staff("invoices.get", { id: invoice.id })).document).toMatchObject({
    calculation: quote.id,
    gross: 3600,
    payment: null,
    lines: [{ quantity: 3, gross: 3005, grossDiscount: 94 }, { gross: 395 }, { gross: 200 }],
  });
  await jumper.changePrices({ S: 2000 });
  await shop.staff("orders.change_buyer", {
    id: order,
    revision: (await shop.staff("orders.get", { order })).revision,
    email: "asha@home.example",
    name: "Asha Verma",
    phone: null,
    address: {
      country: "GB",
      region: "",
      city: "Leeds",
      line1: "2 Mill Street",
      line2: "",
      postcode: "LS1 1AA",
    },
  });
  expect(await shop.staff("taxes.of_order", { order })).toMatchObject({
    calculation: quote.id,
    payBy: "cash",
    cashUnit: 100,
    calculator: { kind: "pakshi", goodsNet: 2504 },
    registration,
    destination: { country: "GB", region: "" },
    lines: [
      {
        variant: jumper.ids["S"],
        quantity: 3,
        price: 1033,
        amount: 3099,
        discount: 94,
        value: 3005,
        taxes: [{ base: 3005, amount: 501 }],
      },
      { kind: "delivery", value: 395, taxes: [{ base: 395, amount: 66 }] },
      { kind: "fee", value: 200, taxes: [{ base: 200, amount: 33 }] },
    ],
  });
  expect((await asha.get(page?.url ?? "")).html).toContain(invoice.url);
});

it("keeps both VAT rates on delivery when only the jumper comes back from two parcels", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [4200, 1] } });
  const book = await shop.publishProduct(
    {},
    { title: "Moor tales", variants: [{ id: "paper", price: pounds(1800), taxClass: "books" }] },
  );
  await shop.staff("stock.count", {
    once: "book",
    changes: [{ product: book.id, variant: "paper", revision: 0, from: 0, to: 1 }],
  });
  const buyer = browserOf(shop, "asha");
  await buyer.add(jumper.ids["S"] ?? "");
  await buyer.add("paper");
  const id = await buyer.buy({ delivery: "post" });
  const { lines } = await shop.staff("orders.get", { order: id });
  const sent = lines.find((line) => line.product === jumper.id);
  assert.isDefined(sent);
  const item = { line: sent.id, quantity: 1 };
  await shop.staff("orders.send", { id, tracking: "jumper", items: [item] });
  await shop.staff("orders.send", { id, tracking: "book" });
  await shop.staff("orders.take_back_and_refund", {
    id,
    once: "jumper",
    from: "buyer",
    things: [{ ...item, restock: true }],
    amount: pounds(4200),
  });
  await shop.settle();

  const documents = await shop.staff("invoices.about", { source: "shop", sourceId: id });
  expect(documents).toHaveLength(2);
  const [invoice, credit] = await Promise.all(
    documents.map(async ({ id }) => (await shop.staff("invoices.get", { id })).document),
  );
  expect(invoice).toMatchObject({ gross: 6395, net: 5649 });
  expect(invoice?.lines.at(-1)).toMatchObject({
    gross: 395,
    taxes: [
      { rate: 200000, taxable: 231, amount: 46 },
      { rate: 0, taxable: 118, amount: 0 },
    ],
  });
  expect(credit).toMatchObject({
    kind: "credit_note",
    corrects: [{ number: invoice?.number }],
    gross: 4200,
    net: 3500,
    taxes: [{ amount: 700 }],
  });
  expect(await buyer.order(id)).toMatchObject({ refunded: pounds(4200), retained: pounds(2195) });
});

async function companyOrder(delivery: "post" | "collect", deposit = false) {
  const shop = await openShop();
  await addDeliveries(shop);
  if (deposit) await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  const shirt = await addProduct(shop, { sizes: { S: [12000, 1], L: [13200, 1] } });
  const checkout = await businessCheckout(shop, shirt.ids["S"] ?? "", delivery);
  const invoice = async (order: string) => {
    const [bill] = await shop.staff("invoices.about", { source: "shop", sourceId: order });
    assert.isDefined(bill);
    return (await shop.staff("invoices.get", { id: bill.id })).document;
  };
  return { shop, shirt, invoice, ...checkout };
}

it("checks billing in the company's country even when the guest collects the order", async () => {
  const { open, place, pay, invoice, buyer } = await companyOrder("collect");
  expect(await open("AU")).toMatchObject({ billing: { country: "AU", taxNumber: "ABN" } });
  expect(await open("MU")).toMatchObject({
    billing: { country: "MU", taxNumber: "VAT", otherNumbers: [{ name: "BRN" }] },
  });
  const bad = { ...employer, place: { ...employer.place, postcode: "LS1 1AA" } };
  await expect(place(bad)).rejects.toMatchObject({
    code: "invalid",
    problems: [{ field: "billing" }],
  });
  await expect(
    place({ ...employer, taxNumber: { name: "ABN", number: "123" } }),
  ).rejects.toMatchObject({
    code: "invalid",
    problems: [{ field: "billing" }],
  });
  const id = await pay();
  expect((await invoice(id)).buyer).toEqual(employer);
  expect(await buyer.order(id)).toMatchObject({ buyerName: employee.name, address: null });
});

it("invoices the employer after a delivery correction between the deposit and balance", async () => {
  const { shop, buyer, pay, invoice } = await companyOrder("post", true);
  const id = await pay();
  const link = (await buyer.order(id))?.toPay;
  assert.isOk(link);
  expect(link.amount).toEqual(pounds(9000));
  const address = { ...destination, line1: "2 Mill Street" };
  const { revision } = await shop.staff("orders.get", { order: id });
  const correction = { id, revision, ...employee, address, phone: null, recipient: "Jane Bell" };
  await expect(
    shop.staff("orders.change_buyer", { ...correction, email: "other@home.example" }),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.staff("orders.change_buyer", correction);
  await expect(
    shop.staff("orders.change_buyer", { ...correction, recipient: "Sam Green" }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await shop.staff("orders.get", { order: id })).toMatchObject({
    buyer: employee,
    recipient: "Jane Bell",
    canChangeBeforeBalance: true,
  });
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(link.url);
  expect(await invoice(id)).toMatchObject({
    buyer: employer,
    place: { country: "GB" },
    gross: 12000,
    net: 10000,
  });
  const order = await buyer.order(id);
  expect(order).toMatchObject({
    buyerName: employee.name,
    address: { ...address, lines: expect.arrayContaining(["Jane Bell"]) },
  });
  const slips = await shop.staff("orders.slips", { orders: [id] });
  expect(slips).toMatchObject([{ name: "Jane Bell", address }]);
  expect(JSON.stringify({ order, slips })).not.toMatch(/Lagoon|Royal Road|20456789|C07012345/u);
  expect(
    await shop.staff("orders.list", { show: "all", search: "Lagoon", cursor: null }),
  ).toMatchObject({ items: [] });
});

const corrected = {
  ...employer,
  taxNumber: { name: "VAT", number: "20456790" },
  otherNumbers: [{ name: "BRN", number: "C07012346" }],
};
const correction = {
  number: "INV-0001",
  buyer: corrected,
  once: "registration",
  reason: "Wrong company registration",
};

it("keeps the accepted company on an upgrade and credits the corrected company for the original payment", async () => {
  const { shop, buyer, pay, invoice, shirt } = await companyOrder("post");
  const id = await pay();
  const pair = await shop.staff("orders.correct_invoice", { id, ...correction });
  await shop.staff("orders.send", { id, tracking: null });
  const { lines, revision } = await shop.staff("orders.get", { order: id });
  const line = lines[0]?.id ?? "";
  const { id: inspection } = await shop.staff("orders.inspect_return", {
    id,
    revision,
    once: "inspection",
    from: "buyer",
    parcel: 1,
    things: [{ line, quantity: 1, restock: true }],
  });
  const change = { id, inspection, items: [{ line, variant: shirt.ids["L"] ?? "" }] };
  const { seen } = await shop.staff("orders.review_exchange", change);
  const next = await shop.staff("orders.exchange", { ...change, seen, once: "upgrade" });
  const link = (await buyer.order(next.id))?.toPay;
  assert.isOk(link);
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(link.url);
  const upgrade = await invoice(next.id);
  expect(upgrade).toMatchObject({ buyer: employer, gross: 1200 });
  expect(await shop.staff("orders.slips", { orders: [next.id] })).toMatchObject([
    { name: "Sam Green", address: destination },
  ]);
  await shop.staff("orders.cancel", next);
  await shop.settle();
  for (const [sourceId, number, company, gross] of [
    [id, pair.invoice.number, corrected, 12000],
    [next.id, upgrade.number, employer, 1200],
  ] as const) {
    const notes = await shop.staff("invoices.about", { source: "shop", sourceId });
    const credit = notes.at(-1);
    assert.isDefined(credit);
    expect((await shop.staff("invoices.get", { id: credit.id })).document).toMatchObject({
      kind: "credit_note",
      corrects: [{ number }],
      buyer: company,
      gross,
    });
  }
});

it("closes the business payment when the guest switches back to a personal purchase", async () => {
  const { shop, buyer, open, place, payAt, invoice } = await companyOrder("collect");
  const { url } = await place(employer);
  const first = buyer.bankOn(await buyer.get(url));
  assert.isNotNull(first);
  expect(await open("MU", browserOf(shop, "another"))).toBeNull();
  expect(await open("MU")).toMatchObject({ typed: { billing: employer } });
  const personal = await place(null);
  expect(await shop.pay(first)).toBe(false);
  const id = await payAt(personal.url);
  expect((await invoice(id)).buyer).toEqual({
    kind: "individual",
    name: employee.name,
    place: null,
  });
});

it("corrects business billing once without changing the sale, delivery or receipt", async () => {
  const { shop, pay, buyer, invoice } = await companyOrder("post");
  const id = await pay();
  const original = await invoice(id);
  const sent = shop.emails.length;
  await shop.advance(day);
  const input = { id, ...correction };
  const editor = {
    staff: { ...mira, permissions: ["orders.read", "payments.read", "orders.edit"] as const },
  };
  const pair = await shop.staff("orders.correct_invoice", input, editor);
  expect(await shop.staff("orders.correct_invoice", input, editor)).toEqual(pair);
  await expect(
    shop.staff("orders.correct_invoice", { ...input, once: "stale" }),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.settle();
  expect(await invoice(id)).toEqual(original);
  expect((await shop.staff("invoices.get", { id: pair.credit_note.id })).document).toMatchObject({
    number: "CN-0001",
    buyer: employer,
    gross: 12000,
    replacedBy: "INV-0002",
    corrects: [{ number: original.number }],
    reason: correction.reason,
  });
  expect((await shop.staff("invoices.get", { id: pair.invoice.id })).document).toMatchObject({
    number: "INV-0002",
    buyer: corrected,
    gross: 12000,
    net: 10000,
    place: { country: "GB" },
    suppliedOn: "2027-03-10",
    taxOn: "2027-03-10",
    taxes: [{ amount: 2000 }],
    calculation: original.calculation,
    payment: original.payment,
    corrects: [{ number: original.number }, { number: "CN-0001" }],
    reason: correction.reason,
  });
  expect(await shop.staff("orders.get", { order: id })).toMatchObject({
    buyer: employee,
    recipient: "Sam Green",
    address: destination,
    paid: pounds(12000),
  });
  expect(await buyer.order(id)).toMatchObject({
    retained: pounds(12000),
    refunded: pounds(0),
    documents: [
      { number: "INV-0001" },
      { number: "CN-0001", credit: null },
      { number: "INV-0002" },
    ],
  });
  expect(await shop.staff("orders.refunds", { id })).toEqual([]);
  expect(await shop.refunds()).toEqual([]);
  expect(shop.emails.slice(sent)).toEqual([]);
});

it("requires an order editor and valid company details before issuing a correction", async () => {
  const { shop, pay } = await companyOrder("collect");
  const id = await pay();
  const input = { id, ...correction };
  await expect(
    shop.staff("orders.correct_invoice", input, {
      staff: { ...mira, permissions: ["orders.read", "payments.read", "people.read"] },
    }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  await expect(
    shop.staff(
      "orders.correct_invoice",
      { ...input, buyer: { ...employer, taxNumber: { name: "ABN", number: "123" } } },
      { staff: { ...mira, language: "fr" } },
    ),
  ).rejects.toMatchObject({
    code: "invalid",
    problems: [{ field: "buyer", label: "Coordonnées de facturation" }],
  });
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toHaveLength(1);
});

it("never replays a correction against a different order or a credit note", async () => {
  const { shop, pay, shirt } = await companyOrder("post");
  const id = await pay();
  const buyer = browserOf(shop, "other");
  await buyer.add(shirt.ids["L"] ?? "");
  const other = await buyer.buy({ delivery: "post" });
  const pair = await shop.staff("orders.correct_invoice", { id, ...correction });
  await expect(
    shop.staff("orders.correct_invoice", { ...correction, id: other }),
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(
    shop.staff("orders.correct_invoice", { id, ...correction, number: pair.credit_note.number }),
  ).rejects.toMatchObject({ code: "not_found" });
  expect(
    await shop.staff("orders.correct_invoice", { ...correction, id: other, number: "INV-0002" }),
  ).toMatchObject({ invoice: { number: "INV-0004" }, credit_note: { number: "CN-0002" } });
});

it("credits only the unreturned shirt and coat and refunds the second shirt against the balance", async () => {
  const { shop, id, things, deposit, balance, buyer } = await twoParcels();
  const [small, medium] = things;
  assert.isDefined(small);
  assert.isDefined(medium);
  const refund = { id, from: "buyer", amount: pounds(3000) } as const;
  await shop.staff("orders.take_back_and_refund", { ...refund, once: "small", things: [small] });
  await shop.settle();
  const pair = await shop.staff("orders.correct_invoice", { id, ...correction });
  expect((await shop.staff("invoices.get", { id: pair.invoice.id })).document).toMatchObject({
    gross: 9000,
    net: 7500,
    taxes: [{ amount: 1500 }],
    buyer: corrected,
    lines: [
      { source: medium.line, gross: 3000 },
      { title: "Field coat", gross: 6000 },
    ],
  });
  const next = { ...refund, once: "medium", things: [medium] };
  await shop.staff("orders.take_back_and_refund", next);
  await shop.staff("orders.take_back_and_refund", next);
  await shop.settle();
  const notes = await shop.staff("invoices.about", { source: "shop", sourceId: id });
  expect(notes).toMatchObject([
    { number: "INV-0001", gross: pounds(12000) },
    { number: "CN-0001", gross: pounds(3000) },
    { number: "CN-0002", gross: pounds(9000) },
    { number: "INV-0002", gross: pounds(9000) },
    { number: "CN-0003", gross: pounds(3000), corrects: ["INV-0002"] },
  ]);
  const last = notes.at(-1);
  assert.isDefined(last);
  expect((await shop.staff("invoices.get", { id: last.id })).document).toMatchObject({
    buyer: corrected,
    net: 2500,
    taxes: [{ amount: 500 }],
    lines: [{ source: medium.line, invoice: pair.invoice.number }],
  });
  expect(await shop.staff("orders.refunds", { id })).toMatchObject([
    { credits: [{ number: "CN-0001" }], parts: [{ payment: deposit, amount: pounds(3000) }] },
    { credits: [{ number: "CN-0003" }], parts: [{ payment: balance, amount: pounds(3000) }] },
  ]);
  expect(await buyer.order(id)).toMatchObject({ refunded: pounds(6000), retained: pounds(6000) });
});

it("waits for a fiscal decision before correcting and withholds the new documents until cleared", async () => {
  const shop = await openShop({
    also: {
      id: "tax_office",
      migrations: [],
      answers: [answerTo(invoices, "issued", () => Effect.succeed({ authority: "office" }))],
    },
  });
  await addDeliveries(shop);
  const shirt = await addProduct(shop, { sizes: { S: [12000, 1] } });
  const { pay, buyer } = await businessCheckout(shop, shirt.ids["S"] ?? "", "post");
  const id = await pay();
  const [bill] = await shop.staff("invoices.about", { source: "shop", sourceId: id });
  assert.isDefined(bill);
  const correct = () => shop.staff("orders.correct_invoice", { id, ...correction });
  const submission = { id: bill.id, authority: "office" };
  await expect(correct()).rejects.toMatchObject({ code: "condition" });
  await shop.during(ask(invoices, "begin_registration", submission));
  await expect(correct()).rejects.toMatchObject({ code: "condition" });
  await shop.during(
    ask(invoices, "record_registration", {
      ...submission,
      result: { status: "accepted", registration: { number: "IRN-1" } },
    }),
  );
  expect(await correct()).toEqual({
    invoice: { id: expect.any(String), number: "INV-0002" },
    credit_note: { id: expect.any(String), number: "CN-0001" },
  });
  await shop.settle();
  expect((await buyer.order(id))?.documents).toMatchObject([{ number: "INV-0001" }]);
});
