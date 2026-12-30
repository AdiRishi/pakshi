import { PlaceSchema } from "@repo/addresses/schema";
import { WireMoney } from "@repo/definition/schema";
import * as Schema from "effect/Schema";

/*
 * What a document says. Amounts are whole smallest units of its currency, and days are such as
 * "2026-12-20".
 */

const Tax = Schema.Struct({
  /** Such as "CGST", or the state and the city in the US. */
  name: Schema.String,
  /** In parts per million, so 10.55% is 105,500. */
  rate: Schema.Int,
  /** What it was worked out from, always without tax. */
  taxable: Schema.Int,
  amount: Schema.Int,
});

/**
 * Why a line has no tax. "export" leaves the country, or is worth more than the seller collects
 * for. "not_registered" stays in the country, in a region where the business collects nothing.
 */
export const WhyNoTax = Schema.Literals([
  "export",
  "not_registered",
  "reverse_charge",
  "voucher",
  "exempt",
]);
export type WhyNoTax = typeof WhyNoTax.Type;

const Parts = Schema.Array(Schema.Struct({ name: Schema.String, ppm: Schema.Int }));
export const Cheaper = Schema.Struct({ upTo: Schema.Int, currency: Schema.String, parts: Parts });

/** The rule used at the time, even if staff later overwrite the same rate ID. */
export const AppliedRate = Schema.Struct({
  id: Schema.NullOr(Schema.String),
  from: Schema.NullOr(Schema.String),
  country: Schema.String,
  region: Schema.String,
  kind: Schema.NullOr(Schema.String),
  parts: Parts,
  cheaper: Schema.NullOr(Cheaper),
});
export type AppliedRate = typeof AppliedRate.Type;

export const DocumentLine = Schema.Struct({
  /** Whoever sells it knows this line by it. A credit note takes back a line of the same name. */
  source: Schema.String,
  /** The original invoice number of this credit line. */
  invoice: Schema.optionalKey(Schema.String),
  /** Accepted tax classification, effective rule and tax-inclusive discount on an order. */
  taxClass: Schema.optionalKey(Schema.NullOr(Schema.String)),
  rateSource: Schema.optionalKey(Schema.NullOr(AppliedRate)),
  grossDiscount: Schema.optionalKey(Schema.Int),
  title: Schema.String,
  /** Such as "Size L, blue". It can be empty. */
  detail: Schema.String,
  /** The HSN or SAC code, for India. */
  code: Schema.NullOr(Schema.String),
  /** Such as "kg". `null` for pieces. */
  unit: Schema.NullOr(Schema.String),
  /** Zero for money that goes back while the buyer keeps the thing. */
  quantity: Schema.Int,
  /** What one costs without tax, before discounts. */
  unitNet: Schema.Int,
  /** What came off all of them, without tax. */
  discount: Schema.Int,
  /** What is left, without tax. */
  net: Schema.Int,
  taxes: Schema.Array(
    Schema.Struct({
      ...Tax.fields,
      /** Whole rate in parts per million when the seller supplied the tax breakdown. */
      of: Schema.optionalKey(Schema.Int),
    }),
  ),
  gross: Schema.Int,
  noTax: Schema.NullOr(WhyNoTax),
});
export type DocumentLine = typeof DocumentLine.Type;

export const Kind = Schema.Literals(["invoice", "credit_note"]);
export type Kind = typeof Kind.Type;

const NamedNumber = Schema.Struct({ name: Schema.String, number: Schema.String });

/** What an issuer says about itself on each document. */
export const Seller = Schema.Struct({
  legalName: Schema.String,
  /** What a company has to say of itself, such as its legal form and its capital. Mostly empty. */
  legalForm: Schema.String,
  place: PlaceSchema,
  /** What the number for the tax is called there, such as "GSTIN" or "ABN". */
  taxNumberName: Schema.String,
  /** Empty for a business without one. */
  taxNumber: Schema.String,
  /** Such as a business registration number. */
  otherNumbers: Schema.Array(NamedNumber),
  /** Small letters at the end, such as how to pay by bank transfer. */
  footer: Schema.String,
});

const Individual = Schema.Struct({
  kind: Schema.Literal("individual"),
  name: Schema.String,
  /** It can be a country and a region without a street. */
  place: Schema.NullOr(PlaceSchema),
});

export const BusinessBuyer = Schema.Struct({
  kind: Schema.Literal("business"),
  /** The legal name and billing address, independent of the place of supply. */
  name: Schema.NonEmptyString,
  place: Schema.Struct({
    ...PlaceSchema.fields,
    line1: Schema.NonEmptyString,
    country: Schema.NonEmptyString,
  }),
  /** The names of the numbers come from the buyer's country. */
  taxNumber: Schema.NullOr(NamedNumber),
  otherNumbers: Schema.Array(NamedNumber),
});

export const Buyer = Schema.Union([Individual, BusinessBuyer]);

/** Where the tax is due. */
export const SupplyPlace = Schema.Struct({ country: Schema.String, region: Schema.String });

/** One place where a registration collects tax. */
export const Collects = Schema.Struct({
  /** A country, such as "FR", or one region of it, such as "US-WA". */
  place: Schema.String,
  /** Whose rates count there. A small shop in Berlin charges Germany's rates in France. */
  ratesOf: SupplyPlace,
  /** Above this net value of the goods, the buyer pays tax at the border, as in the UK above £135. */
  goodsUpTo: Schema.NullOr(WireMoney),
  /** The number that the business has there, if it is another one. */
  taxNumber: Schema.NullOr(Schema.String),
});

export const Sale = Schema.Struct({
  seller: Seller,
  registration: Schema.NullOr(Collects),
  /** The accepted quote or revision that supplied the tax on these lines. */
  calculation: Schema.NonEmptyString,
  taxOn: Schema.String,
  payment: Schema.NullOr(Schema.String),
});

/** An invoice or a credit note as it was issued. Nothing changes it afterwards. */
export const Document = Schema.Struct({
  kind: Kind,
  number: Schema.String,
  issuedOn: Schema.String,
  /** When the buyer got what this is about. */
  suppliedOn: Schema.String,
  currency: Schema.String,
  /** That of the buyer. */
  language: Schema.String,
  seller: Seller,
  buyer: Buyer,
  place: SupplyPlace,
  registration: Schema.optionalKey(Sale.fields.registration),
  calculation: Schema.optionalKey(Sale.fields.calculation),
  taxOn: Schema.optionalKey(Sale.fields.taxOn),
  payment: Schema.optionalKey(Sale.fields.payment),
  reason: Schema.optionalKey(Schema.String),
  /**
   * For a credit note: the invoices that have its lines. For an invoice that takes the place of a wrong
   * one: that one, and the credit note that took it back.
   */
  corrects: Schema.Array(Schema.Struct({ number: Schema.String, issuedOn: Schema.String })),
  /** For a credit note: the number of the invoice that takes the place of the one that was wrong. */
  replacedBy: Schema.optionalKey(Schema.String),
  lines: Schema.Array(
    Schema.Struct({
      ...DocumentLine.fields,
      /** A credit line keeps its invoice's calculation even when the note covers several. */
      calculation: Schema.optionalKey(Sale.fields.calculation),
    }),
  ),
  net: Schema.Int,
  /** By name and rate. */
  taxes: Schema.Array(Tax),
  gross: Schema.Int,
});
export type Document = typeof Document.Type;
