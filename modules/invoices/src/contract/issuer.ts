import * as Schema from "effect/Schema";

import { Seller, SupplyPlace } from "./document.ts";

/** One place where a registration collects tax. */
export const Collects = Schema.Struct({
  /** A country, such as "FR", or one region of it, such as "US-WA". */
  place: Schema.String,
  /** Whose rates count there. A small shop in Berlin charges Germany's rates in France. */
  ratesOf: SupplyPlace,
  /**
   * Only while the goods are worth at most this, in the smallest unit of the market's currency. Above
   * it the buyer pays the tax at the border, as in the UK above £135.
   */
  goodsUpTo: Schema.NullOr(Schema.Int),
  /** The number that the business has there, if it is another one. */
  taxNumber: Schema.NullOr(Schema.String),
});

/** Who issues documents: one tax registration of the business. */
export const IssuerForm = Schema.Struct({
  ...Seller.fields,
  /** Such as "Asia/Kolkata". It says which day it is for this business. */
  timeZone: Schema.String,
  /** The month in which the tax year begins, from 1 to 12. */
  yearStarts: Schema.Int,
  /** What stands before the numbers, such as "RJ/{year}/I". `{year}` becomes the tax year. */
  invoiceFormat: Schema.String,
  creditFormat: Schema.String,
  /** How many digits a number has at least. */
  width: Schema.Int,
  /** For how many years documents are kept. */
  keepsFor: Schema.Int,
  /** Issues whatever doesn't name an issuer. Exactly one does. */
  isMain: Schema.Boolean,
  collects: Schema.Array(Collects),
});
export type IssuerForm = typeof IssuerForm.Type;

export const Issuer = Schema.Struct({ id: Schema.String, ...IssuerForm.fields });
export type Issuer = typeof Issuer.Type;
