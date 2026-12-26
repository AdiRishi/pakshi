import { PlaceSchema } from "@repo/addresses/schema";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { type Issuer, IssuerForm } from "../contract/issuer.ts";

const Row = Schema.Struct({
  id: Schema.String,
  legal_name: Schema.String,
  legal_form: Schema.String,
  place: Schema.fromJsonString(PlaceSchema),
  tax_number_name: Schema.String,
  tax_number: Schema.String,
  other_numbers: Schema.fromJsonString(IssuerForm.fields.otherNumbers),
  footer: Schema.String,
  time_zone: Schema.String,
  year_starts: Schema.Int,
  invoice_format: Schema.String,
  credit_format: Schema.String,
  width: Schema.Int,
  keeps_for: Schema.Int,
  is_main: Schema.Int,
});
const CollectsRow = Schema.Struct({
  issuer_id: Schema.String,
  place: Schema.String,
  rates_country: Schema.String,
  rates_region: Schema.String,
  goods_up_to: Schema.NullOr(Schema.Int),
  tax_number: Schema.NullOr(Schema.String),
});

const readAll = Effect.fnUntraced(function* (which: 0 | 1) {
  const { sql } = yield* Database;
  const all = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Row,
    execute: () => sql`SELECT * FROM invoices_issuers WHERE is_removed = ${which}
      ORDER BY is_main DESC, legal_name, id`,
  });
  const places = SqlSchema.findAll({
    Request: Schema.Void,
    Result: CollectsRow,
    execute: () => sql`SELECT * FROM invoices_collects ORDER BY issuer_id, place`,
  });
  const collects = Map.groupBy(yield* places(), (one) => one.issuer_id);
  return (yield* all()).map((row): Issuer => ({
    id: row.id,
    legalName: row.legal_name,
    legalForm: row.legal_form,
    place: row.place,
    taxNumberName: row.tax_number_name,
    taxNumber: row.tax_number,
    otherNumbers: row.other_numbers,
    footer: row.footer,
    timeZone: row.time_zone,
    yearStarts: row.year_starts,
    invoiceFormat: row.invoice_format,
    creditFormat: row.credit_format,
    width: row.width,
    keepsFor: row.keeps_for,
    isMain: row.is_main === 1,
    collects: (collects.get(row.id) ?? []).map((one) => ({
      place: one.place,
      ratesOf: { country: one.rates_country, region: one.rates_region },
      goodsUpTo: one.goods_up_to,
      taxNumber: one.tax_number,
    })),
  }));
});

/** All who issue documents, the main one first. A business has a handful. */
export const readIssuers = readAll(0);
/** Those that staff took away. They still issue credit notes for their invoices. */
export const readFormerIssuers = readAll(1);

/** Writes an issuer over the one that was there. */
export const writeIssuer = Effect.fnUntraced(function* ({ id, collects, ...issuer }: Issuer) {
  const { sql } = yield* Database;
  if (issuer.isMain) yield* sql`UPDATE invoices_issuers SET is_main = 0 WHERE id <> ${id}`;
  yield* sql`DELETE FROM invoices_issuers WHERE id = ${id}`;
  yield* sql`INSERT INTO invoices_issuers ${sql.insert({
    id,
    legal_name: issuer.legalName,
    legal_form: issuer.legalForm,
    place: JSON.stringify(issuer.place),
    tax_number_name: issuer.taxNumberName,
    tax_number: issuer.taxNumber,
    other_numbers: JSON.stringify(issuer.otherNumbers),
    footer: issuer.footer,
    time_zone: issuer.timeZone,
    year_starts: issuer.yearStarts,
    invoice_format: issuer.invoiceFormat,
    credit_format: issuer.creditFormat,
    width: issuer.width,
    keeps_for: issuer.keepsFor,
    is_main: issuer.isMain ? 1 : 0,
    is_removed: 0,
  })}`;
  for (const { place, ratesOf, goodsUpTo, taxNumber } of collects)
    yield* sql`INSERT INTO invoices_collects ${sql.insert({
      issuer_id: id,
      place,
      rates_country: ratesOf.country,
      rates_region: ratesOf.region,
      goods_up_to: goodsUpTo,
      tax_number: taxNumber,
    })}`;
});
