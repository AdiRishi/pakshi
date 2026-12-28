import { PlaceSchema } from "@repo/addresses/schema";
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

export const DocumentLine = Schema.Struct({
  /** Whoever sells it knows this line by it. A credit note takes back a line of the same name. */
  source: Schema.String,
  /** The original invoice number of this credit line. */
  invoice: Schema.optionalKey(Schema.String),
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
  taxes: Schema.Array(Tax),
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

export const Buyer = Schema.Struct({
  name: Schema.String,
  /** It can be a country and a region without a street. */
  place: Schema.NullOr(PlaceSchema),
  /** Only of a business that gave one. */
  taxNumber: Schema.NullOr(Schema.String),
});

/** Where the tax is due. */
export const SupplyPlace = Schema.Struct({ country: Schema.String, region: Schema.String });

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
  reason: Schema.optionalKey(Schema.String),
  /**
   * For a credit note: the invoices that have its lines. For an invoice that takes the place of a wrong
   * one: that one, and the credit note that took it back.
   */
  corrects: Schema.Array(Schema.Struct({ number: Schema.String, issuedOn: Schema.String })),
  /** For a credit note: the number of the invoice that takes the place of the one that was wrong. */
  replacedBy: Schema.optionalKey(Schema.String),
  lines: Schema.Array(DocumentLine),
  net: Schema.Int,
  /** By name and rate. */
  taxes: Schema.Array(Tax),
  gross: Schema.Int,
});
export type Document = typeof Document.Type;
