import * as calculator from "@repo/definition/numbers/server";
import { regionalNames, type TaxEntry, taxTotal } from "@repo/invoices/amounts";
import type { AppliedRate, Collects } from "@repo/invoices/contract";
import { type WhyNoTax } from "@repo/invoices/rules";

import { areaOf, isLeftOut, placeKey, type TaxPlace, taxPlaceOf } from "./tax-area.ts";
import { type Rate, type TaxPart, taxRules } from "./tax-rules.ts";

const { exact, fromWire, moneyOf, sumOfMoney } = calculator;
const { taxInside, partsFor } = taxRules(calculator);
const isNothing = (weight: calculator.Exact) => weight.compare(0) === 0;

/** One tax registration of the business, with the places where it collects tax. */
export interface Registration {
  readonly id: string;
  readonly place: TaxPlace;
  readonly collects: readonly CollectsAt[];
}

type CollectsAt = typeof Collects.Type;

/**
 * The row that says whose tax a buyer pays. A business in the EU without a row for another of its
 * countries charges the tax of its own there, as one that sells little abroad does.
 */
export function rowFor(
  { place: home, collects }: Registration,
  to: TaxPlace,
): CollectsAt | undefined {
  const rowOf = (place: TaxPlace) =>
    collects.find((one) => one.place === placeKey(place)) ??
    (isLeftOut(place) ? undefined : collects.find((one) => one.place === place.country));
  return rowOf(to) ?? (areaOf(to) === "EU" && areaOf(home) === "EU" ? rowOf(home) : undefined);
}

/** The kind that delivery is, in places that tax it in a way of its own. */
export const deliveryKind = "delivery" as const;

/** A line of an order before its tax. */
export interface TaxedLine {
  readonly isGoods: boolean;
  /** Unchanged goods keep their agreed rate when testing a replacement against the limit. */
  readonly agreed?: AppliedRate | null;
  /** `null` for what most goods are. */
  readonly kind: string | null;
  readonly quantity: number;
  /** Before the discount. */
  readonly amount: number;
  /** What the buyer pays for it. */
  readonly value: number;
}

export interface LineTax {
  readonly source: AppliedRate | null;
  readonly taxes: readonly TaxEntry[];
  /** Why there are none. */
  readonly noTax: WhyNoTax | null;
}

interface Order {
  /** Who sends it. `null` for a business that is registered nowhere. */
  readonly from: Registration | null;
  /** `null` if the buyer comes for it, so that the tax is due where the business is. */
  readonly to: TaxPlace | null;
  readonly currency: string;
  readonly lines: readonly TaxedLine[];
  /**
   * The rate of a kind of goods for a buyer, or `null` if nobody has said one. `ratesOf` is the place
   * whose rates count.
   */
  readonly rateFor: (kind: string | null, ratesOf: TaxPlace, to: TaxPlace) => AppliedRate | null;
}

const sameParts = (parts: readonly TaxPart[]) =>
  parts.map(({ name, ppm }) => `${name}@${ppm}`).join("+");

/** Resolve the applicable registration and rate sources separately from calculating amounts. */
export function taxInputs({ from, to: buyer, currency, lines, rateFor }: Order) {
  const home = from?.place ?? null;
  const to = buyer ?? home;
  const destination = to && taxPlaceOf(to);
  const row = from && destination ? (rowFor(from, destination) ?? null) : null;
  const rate = (kind: string | null) =>
    row && destination ? rateFor(kind, row.ratesOf, destination) : null;
  return {
    home,
    destination,
    row,
    currency,
    usual: rate(null),
    ofDelivery: rate(deliveryKind),
    lines: lines.map(({ agreed, ...line }) => ({
      ...line,
      source: agreed ?? (line.isGoods && line.kind !== null ? rate(line.kind) : null),
    })),
  };
}

/**
 * The tax in each line of an order, in the same order. This is the only place that works one out. `null`
 * if the business collects tax there but the rate is missing or a limit uses another currency.
 *
 * - The business collects tax where it is registered. Elsewhere there is none, and only what leaves the
 *   area of its tax is an export.
 * - A delivery is taxed like the goods that it brings, in the same proportions, unless the place has a
 *   rate for deliveries. If a discount made the goods free, what they cost before counts.
 */
export function taxIn({
  home,
  destination,
  row,
  currency,
  lines,
  usual,
  ofDelivery,
}: ReturnType<typeof taxInputs>) {
  const calculatedWith = (goodsNet: number | null) => ({ kind: "pakshi" as const, goodsNet });
  const without = (
    noTax: WhyNoTax,
    goodsNet: number | null = null,
    rates?: ReadonlyMap<TaxedLine, AppliedRate>,
  ) => ({
    calculator: calculatedWith(goodsNet),
    registration: row,
    lines: lines.map((line): LineTax => ({ taxes: [], noTax, source: rates?.get(line) ?? null })),
  });
  if (!home || !destination) return without("not_registered");
  if (!row) return without(areaOf(destination) === areaOf(home) ? "not_registered" : "export");

  const { ratesOf, goodsUpTo } = row;
  const partsOf = (rate: Rate, line: TaxedLine) => {
    const parts = partsFor(rate, line);
    return ratesOf.country === home.country ? regionalNames(parts, home, destination) : parts;
  };
  const taxWith = (value: number, parts: readonly TaxPart[], source: AppliedRate): LineTax => ({
    source,
    taxes: taxInside(value, parts),
    noTax: parts.length ? null : "exempt",
  });

  if (!usual) return null;
  const goods = [];
  for (const line of lines) {
    if (!line.isGoods) continue;
    const rate = line.source ?? usual;
    if (rate.cheaper && rate.cheaper.currency !== currency) return null;
    goods.push({ line, parts: partsOf(rate, line), source: rate });
  }
  let goodsNet = null;
  if (goodsUpTo !== null) {
    if (goodsUpTo.$money[1] !== currency) return null;
    const net = sumOfMoney(
      currency,
      goods.map(({ line, parts }) => {
        const taxes = taxInside(line.value, parts);
        return moneyOf(line.value, currency).minus(moneyOf(taxTotal(taxes), currency));
      }),
    );
    goodsNet = net.units;
    if (net.compare(fromWire(goodsUpTo)) > 0) {
      const rates = new Map(goods.map(({ line, source }) => [line, source]));
      return without("export", goodsNet, rates);
    }
  }

  const groups = [...Map.groupBy(goods, ({ parts }) => sameParts(parts)).values()];
  const weigh = (by: "value" | "amount") =>
    groups.map((group) => exact(0).plus(...group.map(({ line }) => line[by])));
  const isFree = weigh("value").every(isNothing);
  const weights = weigh(isFree ? "amount" : "value");
  if (ofDelivery?.cheaper && ofDelivery.cheaper.currency !== currency) return null;
  const likeTheGoods = (line: TaxedLine): LineTax => {
    if (weights.every(isNothing)) return taxWith(line.value, partsOf(usual, line), usual);
    const parts = exact(line.value).shares(weights);
    const taxes = groups.flatMap(([one], index) =>
      taxInside(parts[index]?.units ?? 0, one?.parts ?? []),
    );
    return { source: null, taxes, noTax: taxes.length ? null : "exempt" };
  };

  const byLine = new Map(
    goods.map(({ line, parts, source }) => [line, taxWith(line.value, parts, source)]),
  );
  return {
    calculator: calculatedWith(goodsNet),
    registration: row,
    lines: lines.map(
      (line) =>
        byLine.get(line) ??
        (ofDelivery
          ? taxWith(line.value, partsOf(ofDelivery, line), ofDelivery)
          : likeTheGoods(line)),
    ),
  };
}
