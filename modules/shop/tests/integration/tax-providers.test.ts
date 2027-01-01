import type { TaxAction, TaxLookup, TaxRequest } from "@repo/definition/wire";
import { assert, expect, it } from "vitest";

import { businessCheckout, employer } from "../business.ts";
import { addDeliveries, addProduct, allowCash, browserOf, stockOf } from "../buyer.ts";
import { minute, mira, openShop, pounds } from "../site.ts";

const select = { country: "GB", provider: "postcode", expected: null };

async function installed(recording?: (request: TaxAction) => TaxLookup | null) {
  const settings = { POSTCODE_KEY: "sample" };
  const service = { available: true, expiresAt: 0, rate: 250_000 };
  const requests: TaxRequest[] = [];
  const shop = await openShop({
    tax: {
      settings,
      ...(recording && { recording: true }),
      async send(message) {
        const {
          input: { request },
        } = await message.json<{ input: { request: TaxRequest | TaxAction | null } }>();
        if (!request) return Response.json({ ok: "test" });
        if ("action" in request) return Response.json({ ok: recording?.(request) });
        requests.push(request);
        if (!service.available) return Response.json({ ok: { refused: "Unavailable" } });
        const lines = request.lines.toReversed().map(({ id, value, code }) => {
          const ppm = code === "4901.99" ? 0 : service.rate;
          const amount = Math.floor((value * ppm) / (1_000_000 + ppm));
          return {
            id,
            noTax: null,
            taxes: [{ name: "VAT", ppm, of: ppm, base: value, amount }],
          };
        });
        return Response.json({
          ok: {
            reference: `quote-${requests.length}`,
            currency: request.currency,
            lines,
            total: lines.reduce((sum, line) => sum + line.taxes[0]!.amount, 0),
            ...(service.expiresAt && { expiresAt: service.expiresAt }),
          },
        });
      },
    },
  });
  return { shop, settings, service, requests };
}

it("lets settings editors choose a calculator and rejects stale or unknown choices", async () => {
  const { shop } = await installed();
  expect(await shop.staff("taxes.providers", {})).toEqual({
    providers: [{ id: "postcode", title: "Postcode", state: "test", missing: [] }],
    countries: [{ country: "GB", provider: null, registered: true }],
  });
  for (const invalid of [
    { ...select, provider: "unknown" },
    { ...select, country: "IE" },
  ])
    await expect(shop.staff("taxes.set_provider", invalid)).rejects.toMatchObject({
      code: "invalid",
    });
  await shop.staff("taxes.set_provider", select);
  await expect(
    shop.staff("taxes.set_provider", { ...select, provider: null }),
  ).rejects.toMatchObject({
    code: "condition",
  });
  expect((await shop.staff("taxes.providers", {})).countries).toEqual([
    { country: "GB", provider: "postcode", registered: true },
  ]);
});

it("keeps a disconnected choice visible when the seller stops collecting and allows a reset", async () => {
  const { shop, settings } = await installed();
  await shop.staff("taxes.set_provider", select);
  settings.POSTCODE_KEY = "";
  const { issuer } = await shop.staff("taxes.places", {});
  await shop.saveSeller({ collects: [], taxNumber: "" }, issuer);
  expect(await shop.staff("taxes.providers", {})).toEqual({
    providers: [
      {
        id: "postcode",
        title: "Postcode",
        state: "missing",
        missing: [{ name: "POSTCODE_KEY", help: "Under Keys." }],
      },
    ],
    countries: [{ country: "GB", provider: "postcode", registered: false }],
  });
  await shop.staff("taxes.set_provider", { country: "GB", provider: null, expected: "postcode" });
  expect((await shop.staff("taxes.providers", {})).countries).toEqual([]);
});

it("checks the selected provider instead of asking for a local US rate", async () => {
  const { shop, settings } = await installed();
  const { issuer } = await shop.staff("taxes.places", {});
  await shop.saveSeller(
    {
      collects: [
        {
          place: "US",
          ratesOf: { country: "US", region: "" },
          taxNumber: null,
          goodsUpTo: null,
        },
      ],
    },
    issuer,
  );
  await shop.staff("pricing.save_market", {
    id: "usa",
    countries: ["US"],
    revision: 0,
    name: "America",
    currency: "GBP",
  });
  await shop.staff("taxes.set_provider", { ...select, country: "US" });
  const us = async () =>
    (await shop.staff("pricing.readiness", {})).find(({ id }) => id === "usa")?.countries[0];
  expect(await us()).toMatchObject({ provider: { id: "postcode", title: "Postcode" }, tax: [] });
  expect(await shop.attention()).toEqual([]);
  settings.POSTCODE_KEY = "";
  expect(await us()).toMatchObject({ provider: { id: "postcode" }, tax: null });
  expect(await shop.attention()).toMatchObject([{ title: expect.stringContaining("calculator") }]);
});

const reset = { country: "GB", provider: null, expected: "postcode" };
const address = {
  country: "GB",
  line1: "1 Mill Street",
  line2: "",
  city: "Leeds",
  postcode: "LS1 1AA",
  region: "",
};
const post = { delivery: "post" };

async function basket() {
  const installedShop = await installed();
  const { shop } = installedShop;
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [12000, 5], L: [15000, 2] } });
  const buyer = browserOf(shop, "asha");
  const variant = jumper.ids["S"]!;
  await buyer.add(variant);
  const url = await buyer.checkout();
  return { ...installedShop, buyer, jumper, variant, url };
}

it("binds consent to the provider, address and amounts while accepting a refreshed reference", async () => {
  const { shop, buyer, service, url, variant, jumper } = await basket();
  await shop.staff("taxes.set_provider", select);
  const lookup = { ...post, looks: "yes" };
  const first = await buyer.fill(url, await buyer.get(url), lookup);
  expect(first.text).toContain("£24.00");
  expect((await buyer.fill(url, first, { ...post, line1: "2 Mill Street" })).location).toBeNull();
  service.rate = 200_000;
  const next = await buyer.fill(url, first, post);
  expect(next.location).toBeNull();
  expect(next.text).toContain("£20.00");
  await shop.staff("taxes.set_provider", reset);
  expect((await buyer.fill(url, next, { ...post, acceptedChanges: "yes" })).location).toBeNull();
  expect((await stockOf(shop, jumper.id))(variant)).toMatchObject({ held: 1, toSend: 0 });
  await shop.staff("taxes.set_provider", select);
  const page = await buyer.fill(url, await buyer.get(url), lookup);
  const paying = await buyer.pressPay(url, page, post);
  assert.isNotNull(paying.bank);
  await shop.pay(paying.bank);
  const order = await buyer.orderAt(await buyer.comeBack(paying.url));
  await shop.staff("taxes.set_provider", reset);
  expect(await shop.staff("taxes.of_order", { order })).toMatchObject({
    calculation: expect.any(String),
    recordings: [],
    calculator: {
      kind: "provider",
      id: "postcode",
      reference: expect.any(String),
      goodsNet: 10000,
    },
    registration: { ratesOf: { country: "GB", region: "" } },
    quotedAddress: address,
    lines: [
      { variant, value: 12000, source: null, taxes: [{ amount: 2000 }] },
      { kind: "delivery" },
    ],
  });
});

it.each(["refused", "expired", "removed"])(
  "leaves stock and payments alone when the provider is %s",
  async (failure) => {
    const { shop, buyer, service, url, variant, jumper } = await basket();
    await shop.staff("taxes.set_provider", select);
    await buyer.add(variant);
    const page = await buyer.fill(url, await buyer.get(url), { ...post, looks: "yes" });
    expect(page.text).toContain("£48.00");
    if (failure === "refused") service.available = false;
    if (failure === "expired") service.expiresAt = shop.now();
    if (failure === "removed") await shop.removeTaxProviders();
    expect((await buyer.fill(url, page, post)).location).toBeNull();
    expect(await shop.paymentsAtBank()).toEqual([]);
    expect((await stockOf(shop, jumper.id))(variant)).toEqual({ stock: 5, held: 1, toSend: 0 });
  },
);

it.each(["switch", "expiry"])(
  "rechecks a provider %s while closing the previous payment",
  async (change) => {
    const { shop, buyer, service, url, variant, jumper } = await basket();
    await buyer.goToPay(post);
    await buyer.add(variant, 2);
    await shop.staff("taxes.set_provider", select);
    service.expiresAt = shop.now() + 60000;
    const page = await buyer.fill(url, await buyer.get(url), { ...post, looks: "yes" });
    expect(page.text).toContain("£72.00");
    shop.duringNextBankRequest(async () => {
      if (change === "switch") await shop.staff("taxes.set_provider", reset);
      else await shop.advance(61000);
    });
    expect((await buyer.fill(url, page, post)).location).toBeNull();
    expect(await shop.paymentsAtBank()).toEqual([]);
    expect((await stockOf(shop, jumper.id))(variant)).toMatchObject({ held: 1, toSend: 0 });
  },
);

it("quotes the rounded cash draft and fee and rejects stale confirmation after a reset", async () => {
  const { shop, requests, jumper, variant } = await basket();
  await jumper.changePrices({ S: 12033 });
  await shop.staff("taxes.set_provider", select);
  await allowCash(shop, { fee: 200 });
  const id = crypto.randomUUID();
  const { revision } = await shop.staff("orders.save_draft", {
    id,
    revision: 0,
    market: "default",
    language: "en-GB",
    accountId: null,
    name: "Sophie Bell",
    email: "sophie@home.example",
    phone: null,
    address,
    code: null,
    delivery: "post",
    payBy: "cash",
    deposit: null,
    items: [{ variant, quantity: 1 }],
  });
  const key = { id, revision };
  const before = await shop.staff("orders.review_draft", key);
  expect(before).toMatchObject({
    changed: false,
    current: { total: pounds(12200), tax: pounds(2440) },
  });
  expect(requests.at(-1)?.lines).toMatchObject([
    { amount: 12033, value: 12000 },
    { id: "delivery", value: 0 },
    { id: "fee", value: 200 },
  ]);
  await shop.staff("taxes.set_provider", reset);
  await expect(
    shop.staff("orders.submit_draft", { ...key, confirmation: before.confirmation }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await shop.staff("orders.draft", { id })).toMatchObject({ state: "held", payment: null });
});

it("uses the current provider only on the extra charge for an exchange", async () => {
  const { shop, buyer, requests, jumper, service } = await basket();
  const id = await buyer.buy(post);
  await shop.staff("orders.send", { id, tracking: "jumper" });
  const { revision, lines } = await shop.staff("orders.get", { order: id });
  const line = lines[0]!.id;
  const { id: inspection } = await shop.staff("orders.inspect_return", {
    id,
    revision,
    once: crypto.randomUUID(),
    from: "buyer",
    parcel: 1,
    things: [{ line, quantity: 1, restock: true }],
  });
  const choice = { id, inspection, items: [{ line, variant: jumper.ids["L"]! }] };
  const stale = await shop.staff("orders.review_exchange", choice);
  await shop.staff("taxes.set_provider", select);
  const once = crypto.randomUUID();
  await expect(
    shop.staff("orders.exchange", { ...choice, once, seen: stale.seen }),
  ).rejects.toMatchObject({ code: "condition" });
  const review = await shop.staff("orders.review_exchange", choice);
  expect(review).toMatchObject({ returned: pounds(12000), difference: pounds(3000) });
  const input = { ...choice, once, seen: review.seen };
  service.available = false;
  await expect(shop.staff("orders.exchange", input)).rejects.toMatchObject({ code: "condition" });
  expect((await shop.staff("orders.get", { order: id })).returns).toMatchObject([
    { resolution: null },
  ]);
  service.available = true;
  const { id: order } = await shop.staff("orders.exchange", input);
  expect(requests.at(-1)?.lines).toMatchObject([{ amount: 15000, value: 3000 }, { value: 0 }]);
  expect(await shop.staff("taxes.of_order", { order })).toMatchObject({
    calculator: { kind: "provider", id: "postcode" },
    lines: [{ value: 3000, exchangeValue: 15000, taxes: [{ amount: 600 }] }, {}],
  });
  expect(await shop.staff("taxes.of_order", { order: id })).toMatchObject({
    calculator: { kind: "pakshi" },
    lines: [{ taxes: [{ amount: 2000 }] }, {}],
  });
});

it("keeps the original service and jurisdiction for a code-only edit after a switch", async () => {
  const { shop, requests, service } = await installed((request) => {
    if (request.action === "lookup") return { absent: true };
    if (request.action === "reverse") return { reference: `credit-${request.input.sale}` };
    return { reference: request.input.quote };
  });
  await addDeliveries(shop);
  const { issuer } = await shop.staff("taxes.places", {});
  const berlin = {
    line1: "Torstraße 1",
    line2: "",
    city: "Berlin",
    region: "",
    postcode: "10119",
    country: "DE",
  };
  await shop.saveSeller(
    {
      keepsFor: 10,
      place: berlin,
      taxNumber: "DE123456789",
      collects: [
        { place: "DE", ratesOf: { country: "DE", region: "" }, goodsUpTo: null, taxNumber: null },
      ],
    },
    issuer,
  );
  await shop.staff("taxes.set_provider", { ...select, country: "IE" });
  const { id: product } = await shop.publishProduct(
    {},
    {
      title: "Moor tales",
      variants: [
        { id: "audio", options: [{ name: "Edition", value: "Audio" }], price: pounds(6000) },
        {
          id: "paper",
          options: [{ name: "Edition", value: "Paper" }],
          price: pounds(6000),
          hsCode: "4901.99",
        },
      ],
    },
  );
  await shop.staff("stock.count", {
    once: product,
    changes: ["audio", "paper"].map((variant) => ({
      product,
      variant,
      revision: 0,
      from: 0,
      to: 3,
    })),
  });
  const buyer = browserOf(shop, "asha");
  await buyer.add("audio");
  await buyer.add("audio", 1, "Gift");
  const dublin = { delivery: "ireland", country: "IE", city: "Dublin", postcode: "D02 X285" };
  const url = await buyer.checkout();
  const first = await buyer.fill(url, await buyer.get(url), { ...dublin, looks: "yes" });
  const page = await buyer.fill(url, first, { ...dublin, looks: "yes" });
  const payment = await buyer.pressPay(url, page, dublin);
  assert.isNotNull(payment.bank);
  await shop.pay(payment.bank);
  const id = await buyer.orderAt(await buyer.comeBack(payment.url));
  const sale = await shop.staff("taxes.of_order", { order: id });
  expect(sale).toMatchObject({
    calculator: { kind: "provider", id: "postcode" },
    quotedAddress: { country: "IE", city: "Dublin" },
    registration: { ratesOf: { country: "DE", region: "" } },
    lines: [
      { taxes: [{ amount: 1200 }] },
      { taxes: [{ amount: 1200 }] },
      { taxes: [{ amount: 180 }] },
    ],
  });
  await shop.staff("taxes.set_provider", { ...reset, country: "IE" });
  await shop.saveSeller({}, issuer);
  const { revision } = await shop.staff("orders.get", { order: id });
  const change = { id, revision, line: sale.lines[0]!.line, variant: "paper" };
  const review = await shop.staff("orders.review_revision", change);
  expect(review).toMatchObject({
    requiresApproval: true,
    difference: 0,
    taxDifference: -1200,
    after: { code: "4901.99", taxes: [{ amount: 0 }] },
  });
  const apply = (buyerApproved: boolean) =>
    shop.staff("orders.apply_revision", {
      ...change,
      reviewed: review.reviewed,
      buyerApproved,
    });
  await expect(apply(false)).rejects.toMatchObject({ code: "condition" });
  service.available = false;
  await expect(apply(true)).rejects.toMatchObject({ code: "condition" });
  expect((await shop.staff("orders.revisions", { id })).history).toEqual([]);
  service.available = true;
  const { reviewed, after } = await apply(true);
  assert(sale.calculator.kind === "provider" && after.calculator.kind === "provider");
  await shop.settle();
  expect(requests.at(-1)).toMatchObject({
    seller: { place: berlin },
    on: "2027-03-10",
    ratesOf: { country: "DE", region: "" },
    to: { country: "IE", city: "Dublin" },
  });
  expect(await shop.staff("taxes.of_order", { order: id, calculation: reviewed })).toMatchObject({
    calculator: { kind: "provider", id: "postcode" },
    registration: { ratesOf: { country: "DE", region: "" } },
    lines: [{ variant: "paper", taxes: [{ amount: 0 }] }, sale.lines[1], sale.lines[2]],
    recordings: [{ number: "INV-0002", reference: after.calculator.reference }],
  });
  expect(await shop.staff("taxes.of_order", { order: id })).toMatchObject({
    ...sale,
    recordings: [
      { number: "INV-0001", reference: sale.calculator.reference },
      { number: "CN-0001", reference: `credit-${sale.calculator.reference}` },
    ],
  });
});

it("credits the original tax after a reset and erases the quoted street with the buyer", async () => {
  const { shop, buyer, url } = await basket();
  await shop.staff("taxes.set_provider", select);
  const page = await buyer.fill(url, await buyer.get(url), { ...post, looks: "yes" });
  const paying = await buyer.pressPay(url, page, post);
  assert.isNotNull(paying.bank);
  await shop.pay(paying.bank);
  const id = await buyer.orderAt(await buyer.comeBack(paying.url));
  const { payment } = await shop.staff("orders.get", { order: id });
  assert.isNotNull(payment);
  await shop.staff("taxes.set_provider", reset);
  await shop.removeTaxProviders();
  const manager = { staff: { ...mira, passedSecondStep: true } };
  const input = { id, for: { kind: "goodwill", payment, amount: pounds(3000) } } as const;
  const review = await shop.staff("orders.review_refund", input, manager);
  expect(review).toMatchObject({ amount: pounds(3000), tax: pounds(600) });
  await shop.staff(
    "orders.approve_refund",
    { ...input, once: "credit", seen: review.seen },
    manager,
  );
  await shop.settle();
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 3000 }]);
  await shop.staff("orders.send", { id, tracking: null });
  await shop.settle();
  await shop.erase("asha");
  const sale = await shop.staff("taxes.of_order", { order: id });
  expect(sale).not.toHaveProperty("quotedAddress");
  expect(sale).toMatchObject({
    calculator: { kind: "provider", id: "postcode" },
    destination: { country: "GB", region: "" },
    lines: [{ taxes: [{ amount: 2400 }] }, {}],
  });
});

it("recovers lost sale and partial credit replies after split payment, corrected billing and a switch", async () => {
  const writes: TaxAction[] = [];
  const receipts = new Map<string, string>();
  const { shop, service, settings } = await installed((request) => {
    const { operation } = request.input;
    if (request.action === "lookup") {
      const reference = receipts.get(operation);
      return reference ? { reference } : { absent: true };
    }
    writes.push(request);
    receipts.set(operation, request.action === "record" ? "sale-1" : "credit-1");
    return null;
  });
  service.rate = 200_000;
  await shop.staff("taxes.set_provider", select);
  await addDeliveries(shop);
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  const shirt = await addProduct(shop, { sizes: { S: [12000, 1] } });
  const { buyer, pay } = await businessCheckout(shop, shirt.ids["S"]!, "post");
  const id = await pay();
  const link = (await buyer.order(id))?.toPay;
  assert.isOk(link);
  expect(writes).toEqual([]);
  await shop.staff("taxes.set_provider", reset);
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(link.url);
  const evidence = () => shop.staff("taxes.of_order", { order: id });
  const { calculator } = await evidence();
  assert(calculator.kind === "provider");
  expect(writes).toMatchObject([
    {
      action: "record",
      input: {
        number: "INV-0001",
        currency: "GBP",
        quote: calculator.reference,
        lines: [{ gross: 12000, net: 10000, taxes: [{ amount: 2000 }] }, { gross: 0 }],
      },
    },
  ]);
  await shop.staff("orders.correct_invoice", {
    id,
    number: "INV-0001",
    buyer: { ...employer, name: "Lagoon Limited" },
    reason: "Wrong company name",
    once: "correction",
  });
  const { payment } = await shop.staff("orders.get", { order: id });
  assert.isNotNull(payment);
  const manager = { staff: { ...mira, passedSecondStep: true } };
  const input = { id, for: { kind: "goodwill", payment, amount: pounds(3000) } } as const;
  const review = await shop.staff("orders.review_refund", input, manager);
  await shop.staff(
    "orders.approve_refund",
    { ...input, once: "credit", seen: review.seen },
    manager,
  );
  await shop.settle();
  settings.POSTCODE_KEY = "";
  await shop.advance(2 * minute);
  expect(writes).toHaveLength(1);
  expect(await shop.attention()).toMatchObject([{ title: expect.stringContaining("postcode") }]);
  settings.POSTCODE_KEY = "sample";
  shop.elapse(5 * minute);
  const restore = await shop.backUp({ runAfterwards: true });
  await shop.advance(60 * minute);
  expect(await evidence()).toMatchObject({
    recordings: [{ reference: "sale-1" }, { reference: "credit-1" }],
  });
  await restore();
  // The credit can run first and wait one retry interval for the sale.
  await shop.advance(2 * 60 * minute);
  expect(writes).toMatchObject([
    {},
    {
      action: "reverse",
      input: {
        number: "CN-0002",
        currency: "GBP",
        quote: calculator.reference,
        sale: "sale-1",
        lines: [{ gross: 3000, net: 2500, taxes: [{ amount: 500 }] }],
      },
    },
  ]);
  expect(await evidence()).toMatchObject({
    recordings: [
      { operation: writes[0]!.input.operation, reference: "sale-1" },
      { operation: writes[1]!.input.operation, reference: "credit-1" },
    ],
  });
  expect(await shop.attention()).toEqual([]);
});

it("reuses the operation and frozen amounts only after the provider confirms absence", async () => {
  const sales: TaxAction[] = [];
  let absent = false;
  const { shop } = await installed((request) => {
    if (request.action === "lookup") return absent ? { absent: true } : { pending: true };
    sales.push(request);
    return absent ? { reference: "accepted" } : null;
  });
  await shop.staff("taxes.set_provider", select);
  await addDeliveries(shop);
  const shirt = await addProduct(shop, { sizes: { S: [12000, 1] } });
  const { pay } = await businessCheckout(shop, shirt.ids["S"]!, "post");
  const order = await pay();
  await shop.advance(minute);
  expect(sales).toMatchObject([{ action: "record", input: { number: "INV-0001" } }]);
  const [original] = sales;
  const restore = await shop.backUp({ runAfterwards: true });
  absent = true;
  await restore();
  await shop.advance(minute / 2);
  expect(sales).toEqual([original]);
  await shop.advance(5 * minute);
  expect(sales).toEqual([original, original]);
  expect(await shop.staff("taxes.of_order", { order })).toMatchObject({
    recordings: [{ reference: "accepted" }],
  });
});

async function recordingShop() {
  const ledger: TaxAction[] = [];
  const { shop } = await installed((request) => {
    if (request.action === "lookup") return { absent: true };
    ledger.push(request);
    return { reference: request.input.number };
  });
  await shop.staff("taxes.set_provider", select);
  await addDeliveries(shop);
  const shirt = await addProduct(shop, { sizes: { S: [12000, 1], L: [15000, 1] } });
  return { shop, ledger, shirt };
}

it("reverses each cash invoice separately when a cancelled parcel arrives late", async () => {
  const { shop, ledger, shirt } = await recordingShop();
  await allowCash(shop);
  const { buyer, place } = await businessCheckout(shop, shirt.ids["S"]!, "post");
  const { url } = await place(null, "cash");
  const order = await buyer.openOrder(url);
  assert.isOk(order);
  const { id } = order;
  await shop.settle();
  await shop.staff("orders.send", { id, tracking: null });
  await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
  await shop.staff("orders.cancel", { id });
  await shop.advance(minute);
  await shop.staff("orders.report", { id, parcel: 1, state: "delivered", at: shop.now() });
  await shop.advance(minute);
  await shop.staff("orders.report", { id, parcel: 1, state: "lost", at: shop.now() });
  await shop.settle();
  expect(ledger).toMatchObject([
    { action: "record", input: { number: "INV-0001" } },
    { action: "reverse", input: { number: "CN-0001", sale: "INV-0001" } },
    { action: "record", input: { number: "INV-0002" } },
    { action: "reverse", input: { number: "CN-0002", sale: "INV-0002" } },
  ]);
});

it("reverses the original funding when staff cancel an exchange priced by another calculator", async () => {
  const { shop, ledger, shirt } = await recordingShop();
  const { buyer, pay } = await businessCheckout(shop, shirt.ids["S"]!, "post");
  const id = await pay();
  await shop.staff("taxes.set_provider", reset);
  await shop.staff("orders.send", { id, tracking: null });
  const { lines, revision } = await shop.staff("orders.get", { order: id });
  const line = lines[0]!.id;
  const { id: inspection } = await shop.staff("orders.inspect_return", {
    id,
    revision,
    once: "inspection",
    from: "buyer",
    parcel: 1,
    things: [{ line, quantity: 1, restock: true }],
  });
  const change = { id, inspection, items: [{ line, variant: shirt.ids["L"]! }] };
  const { seen } = await shop.staff("orders.review_exchange", change);
  const next = await shop.staff("orders.exchange", { ...change, seen, once: "upgrade" });
  const link = (await buyer.order(next.id))?.toPay;
  assert.isOk(link);
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(link.url);
  await shop.staff("orders.cancel", next);
  await shop.settle();
  expect(ledger).toMatchObject([
    { action: "record", input: { number: "INV-0001" } },
    {
      action: "reverse",
      input: { sale: "INV-0001", lines: [{ gross: 12000, taxes: [{ amount: 2400 }] }] },
    },
  ]);
});

it("ends a stock hold at the provider's earlier deadline and keeps the accepted calculation", async () => {
  const { shop, service } = await installed();
  await addDeliveries(shop);
  await shop.staff("taxes.set_provider", select);
  const { ids } = await addProduct(shop, { sizes: { M: [3000, 3] } });
  const variant = ids["M"]!;
  const buyer = browserOf(shop, "asha");
  await buyer.add(variant);
  const url = await buyer.checkout();
  const page = await buyer.fill(url, await buyer.get(url), { ...post, looks: "yes" });
  const paying = await buyer.pressPay(url, page, post);
  assert.isNotNull(paying.bank);
  await shop.pay(paying.bank);
  const id = await buyer.orderAt(await buyer.comeBack(paying.url));
  const { revision, lines } = await shop.staff("orders.get", { order: id });
  const edit = {
    id,
    revision,
    changes: [{ line: lines[0]!.id, variant, quantity: 2 }],
    additions: [],
  };
  service.rate = 200_000;
  service.expiresAt = shop.now() + minute;
  const review = await shop.staff("orders.review_edit", edit);
  expect(review.after).toMatchObject({ total: 6395, tax: 1065 });
  const send = () =>
    shop.staff("orders.submit_edit", {
      ...edit,
      reviewed: review.reviewed,
      action: { kind: "send", minutes: 10 },
    });
  const first = await send();
  expect(first.until).toBe(service.expiresAt);
  shop.elapse(minute);
  await expect(
    shop.staff("orders.decide_edit", {
      id,
      proposal: first.proposal,
      action: { kind: "confirm", buyerApproved: true },
    }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await shop.staff("stock.item", { item: variant })).toMatchObject({ held: 0, promised: 1 });
  service.expiresAt = shop.now() + 5 * minute;
  const second = await send();
  service.available = false;
  await shop.staff("orders.decide_edit", {
    id,
    proposal: second.proposal,
    action: { kind: "confirm", buyerApproved: true },
  });
  expect(
    await shop.staff("taxes.of_order", { order: id, calculation: second.reviewed }),
  ).toMatchObject({
    calculator: { kind: "provider", id: "postcode", expiresAt: service.expiresAt },
    lines: [
      { value: 6000, taxes: [{ amount: 1000 }] },
      { value: 395, taxes: [{ amount: 65 }] },
    ],
  });
});
