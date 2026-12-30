import type { Json, TaxRequest } from "@repo/definition/wire";
import { expect, it, vi } from "vitest";

import { setDelivery } from "../buyer.ts";
import { openShop, pounds } from "../site.ts";

const london = {
  line1: "1 High Street",
  line2: "",
  city: "London",
  region: "",
  postcode: "SW1A 1AA",
  country: "GB",
};
const parcel = { to: london, grams: null, worth: pounds(12000) };
const sample = { ...parcel, calculator: "postcode" };
const post = {
  id: "post",
  name: { "en-GB": "Post" },
  help: {},
  goesTo: ["GB", "IE"],
  notTo: [],
  collects: false,
  notFor: [],
  price: { by: "order", price: pounds(0) } as const,
  freeFrom: null,
};

const vat = { name: "VAT", ppm: 90_909, of: 90_909, base: 12000, amount: 1000 };
const goods = { id: "goods", taxes: [vat], noTax: null };
const delivery = { id: "delivery", taxes: [], noTax: "exempt" };
const quote = { reference: "q1", currency: "GBP", total: 1000, lines: [delivery, goods] };

async function shopWithTax(seller = true, deliverTo = post.goesTo) {
  const sent: { request: TaxRequest; secrets: Record<string, string> }[] = [];
  const settings = { POSTCODE_KEY: "sample", OTHER_KEY: "private" };
  const service = {
    answer: async (): Promise<Json> => quote,
    async send(this: void, message: Request) {
      const { input } = await message.json<{ input: (typeof sent)[number] }>();
      sent.push(input);
      return Response.json({ ok: await service.answer() });
    },
  };
  const shop = await openShop({ seller, deliverTo, tax: { settings, send: service.send } });
  await setDelivery(shop, { ...post, goesTo: deliverTo });
  return { shop, sent, settings, service, preview: () => shop.staff("shop.try_delivery", sample) };
}

it("previews the requested calculator once with only its own key and leaves the shop on its usual rates", async () => {
  const { shop, sent, preview } = await shopWithTax();
  expect(await preview()).toMatchObject({ offered: [{ tax: pounds(1000), taxReference: "q1" }] });
  expect(await shop.staff("shop.try_delivery", parcel)).toMatchObject({
    offered: [{ tax: pounds(2000) }],
  });
  expect(sent).toEqual([
    {
      secrets: { POSTCODE_KEY: "sample" },
      request: {
        seller: {
          place: expect.objectContaining({ postcode: "LA9 4AB" }),
          taxNumber: "GB123456789",
        },
        on: "2027-03-10",
        ratesOf: { country: "GB", region: "" },
        to: london,
        currency: "GBP",
        lines: [
          {
            id: "goods",
            isGoods: true,
            quantity: 1,
            taxClass: null,
            code: null,
            amount: 12000,
            value: 12000,
          },
          {
            id: "delivery",
            isGoods: false,
            quantity: 1,
            taxClass: null,
            code: null,
            amount: 0,
            value: 0,
          },
        ],
      },
    },
  ]);
});

it("tells the calculator whose rates apply when the seller changes registration", async () => {
  const { shop, sent } = await shopWithTax(false, ["AT", "DE"]);
  const berlin = {
    keepsFor: 10,
    place: {
      line1: "Torstraße 1",
      line2: "",
      city: "Berlin",
      region: "",
      postcode: "10119",
      country: "DE",
    },
    taxNumber: "DE123456789",
  };
  const registration = (country: string) => ({
    place: country,
    ratesOf: { country, region: "" },
    goodsUpTo: null,
    taxNumber: null,
  });
  const vienna = {
    ...parcel,
    to: {
      line1: "Mariahilfer Straße 1",
      line2: "",
      city: "Wien",
      region: "",
      postcode: "1060",
      country: "AT",
    },
  };
  const { id } = await shop.saveSeller({ ...berlin, collects: [registration("DE")] });
  await shop.staff("taxes.set_provider", { country: "AT", provider: "postcode", expected: null });
  expect(await shop.staff("shop.try_delivery", { ...parcel, to: berlin.place })).toMatchObject({
    offered: [{ tax: pounds(1916) }],
  });
  await shop.staff("shop.try_delivery", vienna);
  await shop.saveSeller({ ...berlin, collects: [registration("DE"), registration("AT")] }, id);
  await shop.staff("shop.try_delivery", vienna);
  expect(sent).toMatchObject([
    { request: { to: vienna.to, ratesOf: { country: "DE", region: "" } } },
    { request: { to: vienna.to, ratesOf: { country: "AT", region: "" } } },
  ]);
});

const unavailable = { offered: [], others: [{ id: "post", why: "no_tax" }] };

it("does not substitute the built-in rate when the calculator is missing, disconnected or refuses", async () => {
  const { shop, sent, preview, service, settings } = await shopWithTax();
  expect(await shop.staff("shop.try_delivery", { ...sample, calculator: "removed" })).toEqual(
    unavailable,
  );
  settings.POSTCODE_KEY = "";
  expect(await preview()).toEqual(unavailable);
  expect(sent).toEqual([]);
  settings.POSTCODE_KEY = "sample";
  service.answer = async () => ({ refused: "Cannot use sample" });
  expect(await preview()).toEqual(unavailable);
  service.answer = async () => ({
    ...quote,
    total: 0,
    lines: [delivery, { ...goods, taxes: [], noTax: "exempt" }],
  });
  expect(await preview()).toMatchObject({ offered: [{ tax: pounds(0), taxReference: "q1" }] });
});

it("does not quote an incomplete address or a destination outside the seller's registrations", async () => {
  const { shop, sent } = await shopWithTax();
  expect(
    await shop.staff("shop.try_delivery", { ...sample, to: { ...london, line1: "" } }),
  ).toEqual({
    offered: [],
    others: [{ id: "post", why: "whole_address" }],
  });
  const to = { ...london, country: "IE", postcode: "", city: "Dublin" };
  expect(await shop.staff("shop.try_delivery", { ...sample, to })).toMatchObject({
    offered: [{ tax: null }],
  });
  expect(sent).toEqual([]);
  await setDelivery(shop, { ...post, id: "collect", goesTo: [], collects: true });
  expect(await shop.staff("shop.try_delivery", { ...sample, to })).toMatchObject({
    offered: expect.arrayContaining([
      expect.objectContaining({ id: "collect", tax: pounds(1000) }),
    ]),
  });
  expect(sent.map(({ request }) => request.to.postcode)).toEqual(["LA9 4AB"]);
});

it("applies the saved limit to net goods and refuses another currency before quoting", async () => {
  const { shop, sent, preview } = await shopWithTax(false);
  const gb = { place: "GB", ratesOf: { country: "GB", region: "" }, taxNumber: null };
  const { id } = await shop.saveSeller({ collects: [{ ...gb, goodsUpTo: pounds(11000) }] });
  expect(await preview()).toMatchObject({ offered: [{ tax: pounds(1000) }] });
  await shop.saveSeller({ collects: [{ ...gb, goodsUpTo: pounds(10999) }] }, id);
  expect(await preview()).toMatchObject({ offered: [{ tax: null, taxReference: "q1" }] });
  await shop.saveSeller({ collects: [{ ...gb, goodsUpTo: { $money: [11000, "EUR"] } }] }, id);
  sent.length = 0;
  expect(await preview()).toEqual(unavailable);
  expect(sent).toEqual([]);
});

it("preserves provider rounding but rejects inconsistent lines, rates, bases and totals", async () => {
  const { service, preview } = await shopWithTax();
  const part = (change: Partial<typeof vat>) => ({
    ...quote,
    lines: [delivery, { ...goods, taxes: [{ ...vat, ...change }] }],
  });
  for (const invalid of [
    { ...quote, lines: [goods, goods] },
    { ...quote, lines: [goods] },
    { ...quote, lines: [goods, { ...delivery, id: "other" }] },
    { ...quote, currency: "USD" },
    { ...quote, reference: "" },
    { ...quote, total: 1001 },
    { ...quote, lines: [goods, { ...delivery, noTax: null }] },
    { ...quote, lines: [{ ...goods, noTax: "exempt" }, delivery] },
    { ...quote, lines: [goods, { ...delivery, noTax: "unknown" }] },
    { ...quote, reference: "sample" },
    part({ base: 11999 }),
    part({ amount: 1000.5 }),
    part({ base: 12001 }),
    part({ ppm: 20 }),
    part({ ppm: -1, of: -1 }),
    part({ of: 200000, ppm: 200000 }),
    part({ base: 100 }),
  ]) {
    service.answer = async () => invalid;
    expect(await preview()).toEqual(unavailable);
  }
  service.answer = async () => ({ ...part({ amount: 999 }), total: 999 });
  expect(await preview()).toMatchObject({ offered: [{ tax: pounds(999) }] });
});

it("withdraws an offer when its calculator times out", async () => {
  const { service, preview } = await shopWithTax();
  const started = Promise.withResolvers<void>();
  service.answer = () => {
    started.resolve();
    return new Promise(() => {});
  };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const pending = preview();
    await started.promise;
    await vi.advanceTimersByTimeAsync(5000);
    expect(await pending).toEqual(unavailable);
  } finally {
    vi.useRealTimers();
  }
});

it("uses the country choice for previews and can compare Pakshi before resetting a removed provider", async () => {
  const { shop } = await shopWithTax();
  await shop.staff("taxes.set_provider", { country: "GB", provider: "postcode", expected: null });
  expect(await shop.staff("shop.try_delivery", parcel)).toMatchObject({
    offered: [{ tax: pounds(1000), taxReference: "q1" }],
  });
  await shop.removeTaxProviders();
  expect(await shop.staff("taxes.providers", {})).toEqual({
    providers: [],
    countries: [{ country: "GB", provider: "postcode", registered: true }],
  });
  expect(await shop.staff("shop.try_delivery", parcel)).toEqual(unavailable);
  expect(await shop.staff("shop.try_delivery", { ...parcel, calculator: "pakshi" })).toMatchObject({
    offered: [{ tax: pounds(2000) }],
  });
  await shop.staff("taxes.set_provider", { country: "GB", provider: null, expected: "postcode" });
  expect(await shop.staff("shop.try_delivery", parcel)).toMatchObject({
    offered: [{ tax: pounds(2000) }],
  });
});
