import type { Place } from "@repo/addresses";
import { readAnywhere } from "@repo/addresses/world";
import { dayOf } from "@repo/definition/values";
import type { TaxRequest } from "@repo/definition/wire";
import { taxTotal } from "@repo/invoices/rules";
import { Database, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { TaxTerms } from "../contract/taxes.ts";
import { taxPlaceOf, type TaxPlace } from "../rules/tax-area.ts";
import { rowFor, taxIn, taxInputs, type TaxedLine } from "../rules/tax.ts";
import { rateFor, readOwnRates } from "./rates.ts";
import { registrationNow } from "./registration.ts";
import { quoteThroughSite } from "./through-site.ts";

const readFacts = rowsOf(
  Schema.Struct({
    id: Schema.String,
    kind: Schema.NullOr(Schema.String),
    hsCode: Schema.NullOr(Schema.String),
  }),
);

/** What the tax needs to know of some variants, by their ID. */
export const taxFactsOf = Effect.fnUntraced(function* (variants: readonly string[]) {
  const { sql } = yield* Database;
  const rows = yield* readFacts(sql`SELECT id, tax_class AS kind, hs_code AS hsCode
    FROM shop_variants WHERE ${isOneOf(sql, "id", variants)}`);
  return new Map(rows.map((row) => [row.id, row]));
});

const sellerNow = Effect.gen(function* () {
  const from = yield* registrationNow;
  const on = from ? dayOf(yield* Clock.currentTimeMillis, from.timeZone) : "";
  return { from, on };
});

/**
 * Works out the tax of orders with the registrations and the rates of this moment. `null` if nobody has
 * said how much it is where the order goes. Without a place, the buyer comes for it.
 */
export const taxNow = Effect.fnUntraced(function* (currency: string) {
  const { from, on } = yield* sellerNow;
  const own = yield* readOwnRates;
  const inputs = (lines: readonly TaxedLine[], to: TaxPlace | null) => {
    const place = to ?? from?.seller.place;
    return {
      seller: from?.seller ?? null,
      on: on || null,
      destination: place ? { country: place.country, region: place.region } : null,
      order: taxInputs({
        from,
        to,
        currency,
        lines,
        rateFor: (kind, ratesOf, buyer) => rateFor(own, kind, ratesOf, buyer, on),
      }),
    };
  };
  return {
    issuer: from?.id ?? null,
    /** Every place where the business collects tax. */
    collects: from?.collects ?? [],
    inputs,
    of: (lines: readonly TaxedLine[], to: TaxPlace | null) => quoteTax(inputs(lines, to)),
  };
});

type TaxInputs = Pick<typeof TaxTerms.Type, "seller" | "on" | "destination"> & {
  readonly order: ReturnType<typeof taxInputs>;
};

export function quoteTax({ seller, on, destination, order }: TaxInputs) {
  const result = taxIn(order);
  if (!result) return null;
  return {
    taxes: result.lines,
    terms: {
      calculator: result.calculator,
      seller,
      on,
      registration: result.registration,
      destination,
    },
  };
}

/** Only the delivery test can request an installed calculator. */
export const taxForPreview = Effect.fnUntraced(function* (currency: string, calculator?: string) {
  if (calculator === undefined) {
    const tax = yield* taxNow(currency);
    return (lines: TaxRequest["lines"], to: Place | null) => {
      const result = tax.of(
        lines.map(({ taxClass, ...line }) => ({ ...line, kind: taxClass })),
        to,
      );
      if (!result) return Effect.succeed({ why: "no_tax" } as const);
      const taxes = result.taxes.flatMap((line) => line.taxes);
      return Effect.succeed({ total: taxes.length ? taxTotal(taxes) : null });
    };
  }

  const { from, on } = yield* sellerNow;
  return Effect.fnUntraced(function* (lines: TaxRequest["lines"], to: Place | null) {
    if (!from) return { total: null };
    const place = to ?? from.seller.place;
    const row = rowFor(from, taxPlaceOf(place));
    if (!row) return { total: null };
    const limit = row.goodsUpTo?.$money;
    if (limit && limit[1] !== currency) return { why: "no_tax" } as const;
    const checked = readAnywhere(place);
    if (checked.wrong.length) return { why: "whole_address" } as const;
    const quote = yield* quoteThroughSite(calculator, {
      seller: { place: from.seller.place, taxNumber: row.taxNumber ?? from.seller.taxNumber },
      on,
      ratesOf: row.ratesOf,
      to: checked.place,
      currency,
      lines,
    });
    if (!quote) return { why: "no_tax" } as const;
    return {
      total: limit && quote.goodsNet > limit[0] ? null : quote.total,
      taxReference: quote.reference,
    };
  });
});
