import * as Schema from "effect/Schema";

import { Collects, Seller } from "./document.ts";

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
