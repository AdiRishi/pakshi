import { ppmOf } from "@repo/definition/numbers/server";

import type { Rate, TaxPart } from "../rules/tax-rules.ts";

/*
 * The rates that Pakshi knows, so that nobody has to look them up. An accountant confirms each of them,
 * and what staff write in Studio wins. When a law changes a rate, add its day beside the one before, and
 * the day on which you looked beside the source.
 */

/** Where a rate was read, and on which day somebody last compared it. */
export interface Source {
  readonly title: string;
  readonly url: string;
  readonly checkedOn: string;
}

/**
 * Kinds of goods that some countries tax in another way than most, by the name that a variant has. A
 * country has a rate for one only if it holds for all goods of the kind. Too much tax can be paid back,
 * and too little costs the shop its own money. So nobody has one for food, because sweets and drinks
 * mostly have the usual rate. "books" are printed, and "childrens_clothes" also shoes, for children under 11.
 */
export const knownKinds = ["books", "childrens_clothes", "clothes", "shoes"] as const;
export type KnownKind = (typeof knownKinds)[number];

/** Rates of one thing, each from its day on, the latest first. */
type Dated = readonly { readonly from: string; readonly rate: Rate }[];

interface KnownRates {
  /** What most goods have. */
  readonly usual: Dated;
  readonly kinds: { readonly [Kind in KnownKind]?: Dated };
}

export interface KnownCountry extends KnownRates {
  readonly sources: readonly Source[];
  /** Where the rates are others, by the region of the buyer. */
  readonly inRegion: { readonly [region: string]: KnownRates };
  /** The same for a business that is registered in that region too. */
  readonly ifRegistered: { readonly [region: string]: KnownRates };
}

/** The day of a rate that is older than any order. */
export const always = "2000-01-01";
/** In percent. The other one is from a day on, the latest first. */
type Percent = number | readonly (readonly [from: string, percent: number])[];

const partOf = (name: string, percent: number): TaxPart => ({
  name,
  ppm: ppmOf(percent),
});
const since = (rate: Rate): Dated => [{ from: always, rate }];
const datedOf = (name: string, percent: Percent): Dated =>
  (typeof percent === "number" ? [[always, percent] as const] : percent).map(([from, one]) => ({
    from,
    rate: { parts: [partOf(name, one)], cheaper: null },
  }));
const exempt = since({ parts: [], cheaper: null });
const together = (...parts: readonly (readonly [name: string, percent: number])[]) =>
  since({ parts: parts.map(([name, percent]) => partOf(name, percent)), cheaper: null });

const booksAndChildren = { books: datedOf("HST", 5), childrens_clothes: datedOf("HST", 5) };

const simple = (
  name: string,
  usual: number,
  kinds: { readonly [Kind in KnownKind]?: Percent },
  ...sources: readonly Source[]
): KnownCountry => ({
  sources,
  usual: datedOf(name, usual),
  kinds: Object.fromEntries(
    knownKinds.flatMap((kind) => {
      const percent = kinds[kind];
      return percent === undefined ? [] : [[kind, datedOf(name, percent)]];
    }),
  ),
  inRegion: {},
  ifRegistered: {},
});

const checkedOn = "2026-12-27";
/** Asked for each country, and for the goods of heading 4901 for books. */
const commission: Source = {
  title: "European Commission, Taxes in Europe Database",
  url: "https://ec.europa.eu/taxation_customs/tedb/",
  checkedOn,
};
const spain: Source = {
  title: "Agencia Tributaria, Tipos de IVA 2026",
  url: "https://sede.agenciatributaria.gob.es/static_files/Sede/Tema/IVA/IVA_reperc/Tipos_IVA_2026%2007%20mayo%202026.pdf",
  checkedOn,
};
const ireland: Source = {
  title: "Revenue, VAT on clothing",
  url: "https://www.revenue.ie/en/vat/vat-on-goods/clothing-footwear/clothing.aspx",
  checkedOn,
};
const denmark: Source = {
  title: "Retsinformation, Lov nr. 1001 af 17. november 2026",
  url: "https://www.retsinformation.dk/eli/lta/2026/1001",
  checkedOn,
};

const known = {
  AT: simple("USt", 20, { books: 10 }, commission),
  BE: simple("BTW/TVA", 21, { books: 6 }, commission),
  BG: simple("ДДС", 20, { books: 9 }, commission),
  CY: simple("ΦΠΑ", 19, { books: 3 }, commission),
  CZ: simple("DPH", 21, { books: 0 }, commission),
  DE: simple("MwSt.", 19, { books: 7 }, commission),
  DK: simple("moms", 25, { books: [["2027-07-01", 0]] }, commission, denmark),
  EE: simple("KM", 24, { books: 9 }, commission),
  ES: simple("IVA", 21, { books: 4 }, commission, spain),
  FI: simple("ALV", 25.5, { books: 13.5 }, commission),
  FR: simple("TVA", 20, { books: 5.5 }, commission),
  GR: simple("ΦΠΑ", 24, { books: 6 }, commission),
  HR: simple("PDV", 25, { books: 5 }, commission),
  HU: simple("ÁFA", 27, { books: 5 }, commission),
  IE: simple("VAT", 23, { books: 0, childrens_clothes: 0 }, commission, ireland),
  IT: simple("IVA", 22, { books: 4 }, commission),
  LT: simple("PVM", 21, { books: 5 }, commission),
  LU: simple("TVA", 17, { books: 3, childrens_clothes: 3 }, commission),
  // Its lower rate is only for books in some languages.
  LV: simple("PVN", 21, {}, commission),
  MT: simple("VAT", 18, { books: 5 }, commission),
  NL: simple("btw", 21, { books: 9 }, commission),
  PL: simple("VAT", 23, { books: 5 }, commission),
  PT: simple("IVA", 23, { books: 6 }, commission),
  RO: simple("TVA", 21, { books: 11 }, commission),
  SE: simple("moms", 25, { books: 6 }, commission),
  SI: simple("DDV", 22, { books: 5 }, commission),
  SK: simple("DPH", 23, { books: 5 }, commission),
  GB: simple(
    "VAT",
    20,
    { books: 0, childrens_clothes: 0 },
    {
      title: "HMRC, VAT rates on different goods and services",
      url: "https://www.gov.uk/guidance/rates-of-vat-on-different-goods-and-services",
      checkedOn,
    },
  ),
  CH: simple(
    "MWST/TVA",
    8.1,
    { books: 2.6 },
    {
      title: "Federal Tax Administration, VAT rates",
      url: "https://www.estv.admin.ch/estv/en/home/value-added-tax/vat-rates-switzerland.html",
      checkedOn,
    },
  ),
  NO: simple(
    "MVA",
    25,
    { books: 0 },
    {
      title: "Skatteetaten, Value added tax",
      url: "https://www.skatteetaten.no/en/rates/value-added-tax/",
      checkedOn,
    },
    {
      title: "Skatteetaten, The difference between zero-rating and exemption",
      url: "https://www.skatteetaten.no/en/business-and-organisation/vat-and-duties/vat/how-vat-works/difference-between-exemptions-and-exceptions-from-vat",
      checkedOn,
    },
  ),
  // Section 10 with the fourth schedule, and items 2(i) and 2(j) of the fifth.
  MU: simple(
    "VAT",
    15,
    { books: 0 },
    {
      title: "Mauritius Revenue Authority, The Value Added Tax Act",
      url: "https://www.mra.mu/download/VATAct.pdf",
      checkedOn,
    },
  ),
  AU: simple(
    "GST",
    10,
    {},
    {
      title: "Australian Taxation Office, GST",
      url: "https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst",
      checkedOn,
    },
  ),
  NZ: simple(
    "GST",
    15,
    {},
    { title: "Inland Revenue, GST", url: "https://www.ird.govt.nz/gst", checkedOn },
  ),
  // The invoices module says what CGST, SGST and IGST it is. The price of a piece decides for garments.
  IN: {
    sources: [
      {
        title: "Ministry of Finance, 56th meeting of the GST Council",
        url: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=2168426",
        checkedOn,
      },
      {
        title: "Notification No. 10/2025-Central Tax (Rate), goods without tax",
        url: "https://taxguru.in/goods-and-service-tax/gst-exemption-list-updated-key-goods-tax-free-wef-22nd-sep-2.html",
        checkedOn,
      },
    ],
    usual: datedOf("GST", 18),
    kinds: {
      books: exempt,
      childrens_clothes: upTo2500(),
      clothes: upTo2500(),
      shoes: upTo2500(),
    },
    inRegion: {},
    ifRegistered: {},
  },
  // A business that is registered for GST and HST only charges no tax of a province.
  CA: {
    ...simple(
      "GST",
      5,
      {},
      {
        title: "Canada Revenue Agency, GST/HST calculator and rates",
        url: "https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/charge-collect-which-rate/calculator.html",
        checkedOn,
      },
      {
        title: "Canada Revenue Agency, Point-of-sale rebate on books",
        url: "https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/gi-065/point-sale-rebate-on-books.html",
        checkedOn,
      },
      {
        title: "Canada Revenue Agency, Point-of-sale rebate on children's goods",
        url: "https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/gi-063/point-sale-rebate-on-childrens-goods.html",
        checkedOn,
      },
      {
        title: "British Columbia, Provincial sales tax and its exemptions",
        url: "https://www2.gov.bc.ca/gov/content/taxes/sales-taxes/pst/exemptions",
        checkedOn,
      },
      {
        title: "Manitoba, Retail sales tax",
        url: "https://www.gov.mb.ca/finance/taxation/taxes/retail.html",
        checkedOn,
      },
      {
        title: "Revenu Québec, Printed books",
        url: "https://www.revenuquebec.ca/en/businesses/consumption-taxes/gsthst-and-qst/special-cases-gsthst-and-qst/printed-books/",
        checkedOn,
      },
      {
        title: "Saskatchewan, Provincial sales tax",
        url: "https://www.saskatchewan.ca/business/taxes-licensing-and-reporting/provincial-taxes-policies-and-bulletins/provincial-sales-tax",
        checkedOn,
      },
    ),
    // The part of the province goes back to the buyer at once for these kinds, so 5% are left.
    inRegion: {
      NB: { usual: datedOf("HST", 15), kinds: { books: datedOf("HST", 5) } },
      NL: { usual: datedOf("HST", 15), kinds: { books: datedOf("HST", 5) } },
      NS: { usual: datedOf("HST", 14), kinds: booksAndChildren },
      ON: { usual: datedOf("HST", 13), kinds: booksAndChildren },
      PE: { usual: datedOf("HST", 15), kinds: booksAndChildren },
    },
    ifRegistered: {
      BC: {
        usual: together(["GST", 5], ["PST", 7]),
        kinds: { books: datedOf("GST", 5), childrens_clothes: datedOf("GST", 5) },
      },
      MB: { usual: together(["GST", 5], ["RST", 7]), kinds: {} },
      QC: {
        usual: together(["GST/TPS", 5], ["QST/TVQ", 9.975]),
        kinds: { books: together(["GST/TPS", 5], ["QST/TVQ", 0]) },
      },
      SK: { usual: together(["GST", 5], ["PST", 6]), kinds: {} },
    },
  },
} satisfies { readonly [country: string]: KnownCountry };

export const knownCountries = Object.keys(known);
const isKnown = (country: string): country is keyof typeof known => Object.hasOwn(known, country);
/** What Pakshi knows of a country, if it does. */
export const knownOf = (country: string): KnownCountry | undefined =>
  isKnown(country) ? known[country] : undefined;

/** 5% for a piece of up to ₹2,500, and 18% above. */
function upTo2500(): Dated {
  return since({
    parts: [partOf("GST", 18)],
    cheaper: { upTo: 250_000, currency: "INR", parts: [partOf("GST", 5)] },
  });
}
