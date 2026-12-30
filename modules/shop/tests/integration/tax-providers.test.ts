import type { TaxRequest } from "@repo/definition/wire";
import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, allowCash, browserOf, stockOf } from "../buyer.ts";
import { openShop, pounds } from "../site.ts";

const select = { country: "GB", provider: "postcode", expected: null };

async function installed() {
  const settings = { POSTCODE_KEY: "sample" };
  const service = { available: true, expiresAt: 0, rate: 250_000 };
  const requests: TaxRequest[] = [];
  const shop = await openShop({
    tax: {
      settings,
      async send(message) {
        const {
          input: { request },
        } = await message.json<{ input: { request: TaxRequest | null } }>();
        if (!request) return Response.json({ ok: "test" });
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
            reference: crypto.randomUUID(),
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
