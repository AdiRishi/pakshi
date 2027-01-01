import type { Place } from "@repo/addresses";
import { readAnywhere } from "@repo/addresses/world";
import { dayOf } from "@repo/definition/time";
import type { TaxRequest } from "@repo/definition/wire";
import { taxTotal } from "@repo/invoices/amounts";
import { Database, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { TaxTerms } from "../contract/taxes.ts";
import { taxPlaceOf, type TaxPlace } from "../rules/tax-area.ts";
import { rowFor, taxIn, taxInputs, type TaxedLine } from "../rules/tax.ts";
import { amountOf } from "../rules/totals.ts";
import { selectedProviders } from "./providers.ts";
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

type Terms = typeof TaxTerms.Type;
type Calculator = Terms["calculator"];
type Line = TaxRequest["lines"][number];

export function goodsForTax(
  things: readonly { variant: string; price: number; quantity: number }[],
  values: readonly number[],
  facts: Effect.Success<ReturnType<typeof taxFactsOf>>,
): TaxRequest["lines"] {
  return things.map(({ variant, price, quantity }, index) => ({
    id: `item-${index}`,
    isGoods: true,
    taxClass: facts.get(variant)?.kind ?? null,
    code: facts.get(variant)?.hsCode ?? null,
    quantity,
    amount: amountOf({ price, quantity }),
    value: values[index] ?? 0,
  }));
}

export const chargeForTax = (id: "delivery" | "fee", value: number): Line => ({
  id,
  isGoods: false,
  taxClass: null,
  code: null,
  quantity: 1,
  amount: value,
  value,
});

export const taxNow = Effect.fnUntraced(function* (currency: string) {
  const from = yield* registrationNow;
  const on = from ? dayOf(yield* Clock.currentTimeMillis, from.timeZone) : "";
  const own = yield* readOwnRates;
  const selected = yield* selectedProviders;
  const local = (lines: readonly TaxedLine[], to: TaxPlace | null) =>
    taxInputs({
      from,
      to,
      currency,
      lines,
      rateFor: (kind, ratesOf, buyer) => rateFor(own, kind, ratesOf, buyer, on),
    });
  function inputs(lines: TaxRequest["lines"], to: Place | null, preview?: string) {
    const place = to ?? from?.seller.place;
    if (from && place) {
      const row = rowFor(from, taxPlaceOf(place));
      const provider = preview ?? selected.get(place.country);
      if (row && provider && provider !== "pakshi") {
        const checked = readAnywhere(place);
        if (checked.wrong.length) return { kind: "whole_address" } as const;
        return {
          kind: "provider" as const,
          provider,
          seller: from.seller,
          registration: row,
          on,
          to: checked.place,
          currency,
          lines,
        };
      }
    }
    return {
      kind: "pakshi" as const,
      seller: from?.seller ?? null,
      on: on || null,
      destination: place ? { country: place.country, region: place.region } : null,
      order: local(
        lines.map(({ taxClass, ...line }) => ({ ...line, kind: taxClass })),
        to,
      ),
    };
  }
  return { issuer: from?.id ?? null, collects: from?.collects ?? [], inputs, local };
});

type Inputs = ReturnType<Effect.Success<ReturnType<typeof taxNow>>["inputs"]>;

export const unexpired = (calculator: Calculator, now: number) =>
  calculator.kind === "pakshi" || calculator.expiresAt === null || calculator.expiresAt > now;

/** A fresh quote can have a different reference and lifetime for the same terms. */
export const agreedCalculator = (calculator: Calculator) =>
  calculator.kind === "pakshi"
    ? calculator
    : {
        kind: calculator.kind,
        id: calculator.id,
        goodsNet: calculator.goodsNet,
        ...(calculator.recording && { recording: calculator.recording }),
      };

const overLimit = (registration: Terms["registration"], goodsNet: number) =>
  !!registration?.goodsUpTo && goodsNet > registration.goodsUpTo.$money[0];

export const quoteTax = Effect.fnUntraced(function* (input: Inputs) {
  if (input.kind === "whole_address") return null;
  const { seller, on } = input;
  if (input.kind === "pakshi") {
    const result = taxIn(input.order);
    if (!result) return null;
    return {
      taxes: result.lines,
      terms: {
        calculator: result.calculator,
        seller,
        on,
        registration: result.registration,
        destination: input.destination,
      },
    };
  }
  const { provider, registration, to, currency, lines } = input;
  const limit = registration.goodsUpTo?.$money;
  if (limit && limit[1] !== currency) return null;
  const quote = yield* quoteThroughSite(provider, {
    seller: {
      place: input.seller.place,
      taxNumber: registration.taxNumber ?? input.seller.taxNumber,
    },
    on: input.on,
    ratesOf: registration.ratesOf,
    to,
    currency,
    lines,
  });
  if (!quote) return null;
  const { lines: quoted, ...evidence } = quote;
  const calculator = { kind: "provider" as const, id: provider, ...evidence };
  if (!unexpired(calculator, yield* Clock.currentTimeMillis)) return null;
  const taxes = overLimit(registration, calculator.goodsNet)
    ? lines.map(() => ({ source: null, taxes: [], noTax: "export" as const }))
    : quoted;
  return {
    taxes,
    terms: {
      calculator,
      seller,
      on,
      registration,
      quotedAddress: to,
      destination: { country: to.country, region: to.region },
    },
  };
});

export const taxForPreview = Effect.fnUntraced(function* (currency: string, calculator?: string) {
  const { inputs } = yield* taxNow(currency);
  return Effect.fnUntraced(function* (lines: TaxRequest["lines"], to: Place | null) {
    const input = inputs(lines, to, calculator);
    if (input.kind === "whole_address") return { why: input.kind };
    const quote = yield* quoteTax(input);
    if (!quote) return { why: "no_tax" } as const;
    const taxes = quote.taxes.flatMap((line) => line.taxes);
    const source = quote.terms.calculator;
    const quoted =
      source.kind === "provider" && !overLimit(quote.terms.registration, source.goodsNet);
    return {
      total: quoted || taxes.length ? taxTotal(taxes) : null,
      ...(source.kind === "provider" && { taxReference: source.reference }),
    };
  });
});
