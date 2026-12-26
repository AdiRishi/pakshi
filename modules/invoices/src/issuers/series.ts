import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import type { Issuer, IssuerForm, Kind } from "../contract/index.ts";
import { numberOf, prefixOf } from "../rules/series.ts";

const Next = Schema.Struct({ next: Schema.Int });

/** The series that a document of this day gets its number from. */
export const prefixFor = (issuer: IssuerForm, kind: Kind, day: string) =>
  prefixOf(kind === "invoice" ? issuer.invoiceFormat : issuer.creditFormat, day, issuer.yearStarts);

/** Takes a number. It is given back if the transaction is undone, so no number is ever left out. */
export const takeNumber = Effect.fnUntraced(function* (issuer: Issuer, kind: Kind, day: string) {
  const { sql } = yield* Database;
  const prefix = prefixFor(issuer, kind, day);
  const take = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Next,
    execute: () => sql`INSERT INTO invoices_series (issuer_id, kind, prefix, next)
      VALUES (${issuer.id}, ${kind}, ${prefix}, 2)
      ON CONFLICT DO UPDATE SET next = next + 1 RETURNING next`,
  });
  const count = (yield* Effect.orDie(take())).next - 1;
  return { prefix, count, number: numberOf(prefix, count, issuer.width) };
});

/**
 * Whether two formats can give the same number, now or in another tax year. "A" and "A1" can, because
 * the 11th of the first is the first of the second.
 */
export function canMeet(one: string, other: string) {
  const years = String.raw`(?:\d{2}-\d{2}|\d{4})`;
  const fits = (format: string, text: string) =>
    new RegExp(
      `^${format
        .split("{year}")
        .map((part) => RegExp.escape(part))
        .join(years)}\\d*$`,
      "u",
    ).test(text.replace("{year}", "2026"));
  return one === other || fits(one, other) || fits(other, one);
}

const Begun = Schema.Struct({ hasBegun: Schema.Int });

/** The number that the next document gets, for staff to look at. */
export const nextNumber = Effect.fnUntraced(function* (issuer: Issuer, kind: Kind, day: string) {
  const { sql } = yield* Database;
  const prefix = prefixFor(issuer, kind, day);
  const begun = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Begun,
    execute: () => sql`SELECT EXISTS (SELECT 1 FROM invoices_documents
      WHERE issuer_id = ${issuer.id} AND kind = ${kind} AND prefix = ${prefix}) AS hasBegun`,
  });
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Next,
    execute: () => sql`SELECT next FROM invoices_series
      WHERE issuer_id = ${issuer.id} AND kind = ${kind} AND prefix = ${prefix}`,
  });
  const [found] = yield* read();
  const count = found?.next ?? 1;
  const { hasBegun } = yield* Effect.orDie(begun());
  return { number: numberOf(prefix, count, issuer.width), count, hasBegun: hasBegun === 1 };
});
