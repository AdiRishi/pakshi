import { countries } from "@repo/addresses/world";
import { wireMoney, type WireMoney } from "@repo/definition/wire";
import { expect, it } from "vitest";

import type { TaxPlace } from "../../src/rules/tax-area.ts";
import { taxIn, taxInputs, type Registration, type TaxedLine } from "../../src/rules/tax.ts";
import { knownCountries, knownOf } from "../../src/tax/known.ts";
import { type OwnRate, rateFor } from "../../src/tax/rates.ts";

const place = (country: string, region = ""): TaxPlace => ({ country, region });
const collects = (where: string, goodsUpTo: WireMoney | null = null) => ({
  taxNumber: null,
  place: where,
  ratesOf: place(where.slice(0, 2), where.slice(3)),
  goodsUpTo,
});
const seller = (home: TaxPlace, ...rows: Registration["collects"]): Registration => ({
  id: "main",
  place: home,
  collects: rows.length ? rows : [collects(home.country)],
});
const thing = (value: number, kind: string | null = null, quantity = 1): TaxedLine => ({
  isGoods: true,
  kind,
  quantity,
  amount: value,
  value,
});
const delivery = (value: number): TaxedLine => ({ ...thing(value), isGoods: false });

const taxOf = (
  from: Registration,
  to: TaxPlace | null,
  lines: readonly TaxedLine[],
  {
    on = "2027-01-15",
    currency = "INR",
    own = [],
  }: { on?: string; currency?: string; own?: readonly OwnRate[] } = {},
) =>
  taxIn(
    taxInputs({
      from,
      to,
      currency,
      lines,
      rateFor: (kind, ratesOf, buyer) => rateFor(own, kind, ratesOf, buyer, on),
    }),
  );
const amounts = (taxed: ReturnType<typeof taxIn>) =>
  taxed?.lines.map(
    ({ taxes, noTax }) => noTax ?? taxes.map(({ name, amount }) => `${name} ${amount}`),
  );

const jaipur = seller(place("IN", "RJ"));

/*
 * The sums of the tax offices themselves:
 * - HMRC, VAT Notice 700, 7.3.1 and 31.2: https://www.gov.uk/guidance/vat-guide-notice-700
 * - GST Council of India, rule 35: https://gstcouncil.gov.in/sites/default/files/e-version-gst-flyers/Valution_in_GST_new.pdf
 * - ATO, a tax invoice is due above A$82.50, which is A$75 before GST: https://www.ato.gov.au/business/gst/tax-invoices
 */
it.each([
  ["GB", 240, "VAT 40"],
  ["GB", 16_000, "VAT 2667"],
  ["GB", 9396, "VAT 1566"],
  ["GB", 10_200, "VAT 1700"],
  ["AU", 8250, "GST 750"],
])("finds the tax in a price of %s as its tax office does: %i", (country, value, tax) => {
  expect(amounts(taxOf(seller(place(country)), place(country), [thing(value)]))).toEqual([[tax]]);
});

it("splits the tax of India between the state and the country, and not between two states", () => {
  expect(amounts(taxOf(jaipur, place("IN", "MH"), [thing(10_000)]))).toEqual([["IGST 1525"]]);
  // Half of the rate is rounded by itself, so the two are always equal.
  expect(amounts(taxOf(jaipur, place("IN", "RJ"), [thing(10_000)]))).toEqual([
    ["CGST 763", "SGST 763"],
  ]);
});

it("takes the lower rate for clothes in India up to ₹2,500 before tax", () => {
  const one = (value: number, quantity = 1) =>
    amounts(taxOf(jaipur, place("IN", "MH"), [thing(value, "clothes", quantity)]));
  expect(one(262_500)).toEqual([["IGST 12500"]]);
  expect(one(262_501)).toEqual([["IGST 40043"]]);
  // A dress for a child is one of them, also if the shop calls it so for buyers in Britain.
  const dress = [thing(105_000, "childrens_clothes")];
  expect(amounts(taxOf(jaipur, place("IN", "MH"), dress))).toEqual([["IGST 5000"]]);
  // Two for ₹5,250 cost ₹2,500 each.
  expect(one(525_000, 2)).toEqual([["IGST 25000"]]);
});

it("taxes a delivery like the goods that it brings", () => {
  const kendal = seller(place("GB"));
  const lines = [thing(8400), thing(3600, "childrens_clothes", 2), delivery(395)];
  const taxed = taxOf(kendal, place("GB"), lines);
  expect(amounts(taxed)).toEqual([["VAT 1400"], ["VAT 0"], ["VAT 46", "VAT 0"]]);
  expect(taxed?.lines[2]?.taxes).toMatchObject([
    { ppm: 200_000, base: 277 },
    { ppm: 0, base: 118 },
  ]);
  // A code made the boots free. Their delivery still has their rate.
  const free = { ...thing(3600, "childrens_clothes"), value: 0 };
  expect(amounts(taxOf(kendal, place("GB"), [free, delivery(395)]))).toEqual([
    ["VAT 0"],
    ["VAT 0"],
  ]);
  expect(amounts(taxOf(jaipur, place("IN", "MH"), [thing(500, "books"), delivery(50)]))).toEqual([
    "exempt",
    "exempt",
  ]);
});

it("collects tax where the business is registered, and says why there is none elsewhere", () => {
  const berlin = seller(place("DE"), collects("DE"), collects("FR"));
  const shirts = [thing(15_800)];
  expect(amounts(taxOf(berlin, place("FR"), shirts))).toEqual([["TVA 2633"]]);
  expect(amounts(taxOf(berlin, place("CH"), shirts))).toEqual(["export"]);
  // The buyer comes for it.
  expect(amounts(taxOf(berlin, null, shirts))).toEqual([["MwSt. 2523"]]);

  const portland = seller(place("US", "OR"), collects("US-WA"));
  expect(amounts(taxOf(portland, place("US", "ID"), shirts))).toEqual(["not_registered"]);
  // Nobody has said how much it is in Washington, so nothing can be sold there.
  expect(taxOf(portland, place("US", "WA"), shirts)).toBeNull();
});

it("never takes a sale inside the EU for an export", () => {
  const berlin = seller(place("DE"));
  // €119.00 are €100.00 and €19.00, in Vienna as at home.
  expect(amounts(taxOf(berlin, place("AT"), [thing(11_900)]))).toEqual([["MwSt. 1900"]]);
  const unregistered = { ...berlin, collects: [] };
  expect(amounts(taxOf(unregistered, place("AT"), [thing(11_900)]))).toEqual(["not_registered"]);
  const kendal = seller(place("GB"));
  expect(amounts(taxOf(kendal, place("AT"), [thing(11_900)]))).toEqual(["export"]);
});

it("knows whose tax counts on islands and in small states", () => {
  const paris = seller(place("FR"));
  const madrid = seller(place("ES", "M"));
  // The Isle of Man goes by Britain, and Monaco by France.
  expect(amounts(taxOf(seller(place("GB")), place("IM"), [thing(12_000)]))).toEqual([["VAT 2000"]]);
  expect(amounts(taxOf(paris, place("MC"), [thing(12_000)]))).toEqual([["TVA 2000"]]);
  expect(amounts(taxOf(madrid, place("ES", "B"), [thing(12_100)]))).toEqual([["IVA 2100"]]);
  for (const region of ["GC", "TF", "CE", "ML"])
    expect(amounts(taxOf(madrid, place("ES", region), [thing(12_100)]))).toEqual(["export"]);
});

it("leaves the tax to the border for goods worth more than £135 without it", () => {
  const abroad = seller(
    place("IN", "RJ"),
    collects("IN"),
    collects("GB", wireMoney(13_500, "GBP")),
  );
  const tax = (value: number) =>
    amounts(taxOf(abroad, place("GB"), [thing(value), delivery(1500)], { currency: "GBP" }));
  expect(tax(16_200)).toEqual([["VAT 2700"], ["VAT 250"]]);
  expect(tax(16_202)).toEqual(["export", "export"]);
});

it("knows what a province of Canada adds, and that its own tax needs a registration there", () => {
  const toronto = seller(place("CA", "ON"));
  const vancouver = seller(place("CA", "BC"), collects("CA"), collects("CA-BC"));
  const lines = [thing(11_300)];
  expect(amounts(taxOf(toronto, place("CA", "ON"), lines))).toEqual([["HST 1300"]]);
  expect(amounts(taxOf(toronto, place("CA", "BC"), [thing(10_500)]))).toEqual([["GST 500"]]);
  expect(amounts(taxOf(vancouver, place("CA", "BC"), [thing(11_200)]))).toEqual([
    ["GST 500", "PST 700"],
  ]);
});

it("takes the part of the province off books in Canada", () => {
  const toronto = seller(place("CA", "ON"));
  const montreal = seller(place("CA", "QC"), collects("CA"), collects("CA-QC"));
  expect(amounts(taxOf(toronto, place("CA", "ON"), [thing(10_500, "books")]))).toEqual([
    ["HST 500"],
  ]);
  expect(amounts(taxOf(montreal, place("CA", "QC"), [thing(10_500, "books")]))).toEqual([
    ["GST/TPS 500", "QST/TVQ 0"],
  ]);
});

it("prefers what staff wrote for a kind to the usual rate of a region", () => {
  const toronto = seller(place("CA", "ON"));
  const own: OwnRate = {
    id: "food",
    country: "CA",
    region: "",
    kind: "Food",
    starts_on: "2027-01-01",
    parts: [],
    cheaper: null,
  };
  const basket = [thing(11_300, "Food"), thing(11_300)];
  expect(amounts(taxOf(toronto, place("CA", "ON"), basket, { own: [own] }))).toEqual([
    "exempt",
    ["HST 1300"],
  ]);
});

it("changes a rate on the day that the law says", () => {
  const book = (on: string) =>
    amounts(taxOf(seller(place("DK")), place("DK"), [thing(12_500, "books")], { on }));
  expect(book("2027-06-30")).toEqual([["moms 2500"]]);
  expect(book("2027-07-01")).toEqual([["moms 0"]]);
});

it("names only countries that there are, each with a source", () => {
  for (const country of knownCountries) {
    expect(countries).toContain(country);
    expect(knownOf(country)?.sources.length).toBeGreaterThan(0);
  }
});
