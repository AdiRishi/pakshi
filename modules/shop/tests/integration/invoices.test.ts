import { assert, expect, it } from "vitest";

import { businessCheckout, destination, employee, employer } from "../business.ts";
import { addDeliveries, addProduct, allowCash, browserOf } from "../buyer.ts";
import { openShop, pounds } from "../site.ts";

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
  const correction = { id, ...employee, address, phone: null, recipient: "Jane Bell" };
  await expect(
    shop.staff("orders.change_buyer", { ...correction, email: "other@home.example" }),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.staff("orders.change_buyer", correction);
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

it("charges the employer for the upgrade and sends it to the original recipient", async () => {
  const { shop, buyer, pay, invoice, shirt } = await companyOrder("post");
  const id = await pay();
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
  expect(await invoice(next.id)).toMatchObject({ buyer: employer, gross: 1200 });
  expect(await shop.staff("orders.slips", { orders: [next.id] })).toMatchObject([
    { name: "Sam Green", address: destination },
  ]);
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
