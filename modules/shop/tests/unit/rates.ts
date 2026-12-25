import { rate } from "../../src/rules/money.ts";
import type { Collects, Issuer, TaxRate } from "../../src/rules/tax.ts";

/*
 * The rates of the worked examples, as staff would keep them in Studio. MONEY.md links the official
 * source of each. Amounts are in the smallest unit, so ₹2,500 is 250,000.
 */

const since = { from: "2025-09-22", until: null } as const;

const india = (taxClass: string, percent: number, unitNetUpTo: number | null): TaxRate[] => [
  {
    country: "IN",
    region: null,
    taxClass,
    applies: "same_region",
    unitNetUpTo,
    ...since,
    parts: [
      { name: "CGST", ppm: rate(percent / 2) },
      { name: "SGST", ppm: rate(percent / 2) },
    ],
  },
  {
    country: "IN",
    region: null,
    taxClass,
    applies: "other_region",
    unitNetUpTo,
    ...since,
    parts: [{ name: "IGST", ppm: rate(percent) }],
  },
];

const flat = (country: string, taxClass: string, name: string, percent: number): TaxRate => ({
  country,
  region: null,
  taxClass,
  applies: "any",
  unitNetUpTo: null,
  from: "2020-01-01",
  until: null,
  parts: [{ name, ppm: rate(percent) }],
});

export const rates: readonly TaxRate[] = [
  ...india("garments", 5, 250_000),
  ...india("garments", 18, null),
  ...india("standard", 18, null),
  flat("MU", "standard", "VAT", 15),
  flat("AU", "standard", "GST", 10),
  flat("GB", "standard", "VAT", 20),
  flat("GB", "zero", "VAT", 0),
  flat("DE", "standard", "VAT", 19),
  flat("FR", "standard", "VAT", 20),
  // Seattle, location code 1726, from 1 October to 31 December 2026.
  {
    country: "US",
    region: "WA",
    taxClass: "standard",
    applies: "any",
    unitNetUpTo: null,
    from: "2026-10-01",
    until: "2027-01-01",
    parts: [
      { name: "WA state", ppm: rate(6.5) },
      { name: "Seattle", ppm: rate(4.05) },
    ],
  },
];

const collects = (
  place: string,
  country: string,
  region: string | null = null,
  more: Partial<Collects> = {},
): Collects => ({
  place,
  ratesOf: { country, region },
  goodsUpTo: null,
  taxNumber: null,
  ...more,
});

/** Each is the registration of a place that sends, with where it collects tax and whose rates count there. */
export const issuers = {
  // Jaipur. It also has a UK number, for parcels worth up to £135.
  rangrez: {
    id: "rangrez-rj",
    country: "IN",
    region: "RJ",
    taxNumber: "08AABCR1234M1Z6",
    collects: [
      collects("IN", "IN"),
      collects("GB", "GB", null, { goodsUpTo: 13_500, taxNumber: "GB 987 6543 21" }),
    ],
  },
  ravinala: {
    id: "ravinala-mu",
    country: "MU",
    region: null,
    taxNumber: "VAT20412345",
    collects: [collects("MU", "MU")],
  },
  fernwoodAu: {
    id: "fernwood-au",
    country: "AU",
    region: "VIC",
    taxNumber: "ABN 51 824 753 556",
    collects: [collects("AU", "AU")],
  },
  // Portland. Oregon has no sales tax, and the business is registered in Washington.
  fernwood: {
    id: "fernwood-or",
    country: "US",
    region: "OR",
    taxNumber: "93-1234567",
    collects: [collects("US-WA", "US", "WA", { taxNumber: "WA UBI 604 123 456" })],
  },
  tarn: {
    id: "tarn-gb",
    country: "GB",
    region: null,
    taxNumber: "GB 123 4567 89",
    collects: [collects("GB", "GB")],
  },
  // Berlin, with the one-stop shop: the buyer's country's rates.
  leinen: {
    id: "leinen-de",
    country: "DE",
    region: null,
    taxNumber: "DE 123 456 789",
    collects: [collects("DE", "DE"), collects("FR", "FR")],
  },
  // Berlin, below 10,000 euros a year to other countries: Germany's rates everywhere.
  klein: {
    id: "klein-de",
    country: "DE",
    region: null,
    taxNumber: "DE 987 654 321",
    collects: [collects("DE", "DE"), collects("FR", "DE")],
  },
} satisfies { readonly [name: string]: Issuer };
