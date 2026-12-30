import { dayOf } from "@repo/definition/values";
import { Database, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { TaxPlace } from "../rules/tax-area.ts";
import { taxIn, type TaxedLine } from "../rules/tax.ts";
import { rateFor, readOwnRates } from "./rates.ts";
import { registrationNow } from "./registration.ts";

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

/**
 * Works out the tax of orders with the registrations and the rates of this moment. `null` if nobody has
 * said how much it is where the order goes. Without a place, the buyer comes for it.
 */
export const taxNow = Effect.fnUntraced(function* (currency: string) {
  const from = yield* registrationNow;
  const own = yield* readOwnRates;
  const on = from ? dayOf(yield* Clock.currentTimeMillis, from.timeZone) : "";
  return {
    issuer: from?.id ?? null,
    /** Every place where the business collects tax. */
    collects: from?.collects ?? [],
    of: (lines: readonly TaxedLine[], to: TaxPlace | null) => {
      const result = taxIn({
        from,
        to,
        currency,
        lines,
        rateFor: (kind, ratesOf, buyer) => rateFor(own, kind, ratesOf, buyer, on),
      });
      if (!result) return null;
      const place = to ?? from?.seller.place;
      return {
        taxes: result.lines,
        terms: {
          calculator: result.calculator,
          seller: from?.seller ?? null,
          on: on || null,
          registration: result.registration,
          destination: place ? { country: place.country, region: place.region } : null,
        },
      };
    },
  };
});
