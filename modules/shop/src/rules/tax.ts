import { million, partOf, shares } from "@repo/definition/numbers";
import type { AppliedRate, Collects } from "@repo/invoices/contract";
import { regionalNames, type TaxEntry, taxTotal, type WhyNoTax } from "@repo/invoices/rules";

import { areaOf, isLeftOut, placeKey, type TaxPlace, taxPlaceOf } from "./tax-area.ts";

export type Rate = Pick<AppliedRate, "parts" | "cheaper">;
export type TaxPart = Rate["parts"][number];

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

const wholeOf = (parts: readonly TaxPart[]) => parts.reduce((sum, { ppm }) => sum + ppm, 0);

/**
 * The tax that an amount includes. Each part is rounded by itself, so two equal parts are always equal,
 * as CGST and SGST must be. What is left after all parts is the price without tax.
 */
const taxInside = (amount: number, parts: readonly TaxPart[]): readonly TaxEntry[] => {
  const of = wholeOf(parts);
  return parts.map(({ name, ppm }) => ({
    name,
    ppm,
    of,
    base: amount,
    amount: partOf(amount, ppm, million + of),
  }));
};

/** The limit is about the price of a piece without the lower tax, and nothing here is rounded. */
const partsFor = (
  { parts, cheaper }: Rate,
  { value, quantity }: Pick<TaxedLine, "value" | "quantity">,
): readonly TaxPart[] =>
  cheaper &&
  BigInt(value) * BigInt(million) <=
    BigInt(cheaper.upTo) * BigInt(quantity) * BigInt(million + wholeOf(cheaper.parts))
    ? cheaper.parts
    : parts;

/** The tax in the price of one piece, as an order would have it, and whether the lower rate counts. */
export function taxInPiece(price: number, rate: Rate) {
  const parts = partsFor(rate, { value: price, quantity: 1 });
  return { tax: taxTotal(taxInside(price, parts)), isLower: parts === rate.cheaper?.parts };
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
  const calculator = (goodsNet: number | null) => ({ kind: "pakshi" as const, goodsNet });
  const without = (
    noTax: WhyNoTax,
    goodsNet: number | null = null,
    rates?: ReadonlyMap<TaxedLine, AppliedRate>,
  ) => ({
    calculator: calculator(goodsNet),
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
    const [limit, limitCurrency] = goodsUpTo.$money;
    if (limitCurrency !== currency) return null;
    goodsNet = goods.reduce(
      (sum, { line, parts }) => sum + line.value - taxTotal(taxInside(line.value, parts)),
      0,
    );
    if (goodsNet > limit) {
      const rates = new Map(goods.map(({ line, source }) => [line, source]));
      return without("export", goodsNet, rates);
    }
  }

  const groups = [...Map.groupBy(goods, ({ parts }) => sameParts(parts)).values()];
  const weigh = (by: "value" | "amount") =>
    groups.map((group) => group.reduce((sum, { line }) => sum + line[by], 0));
  const isFree = weigh("value").every((weight) => weight === 0);
  const weights = weigh(isFree ? "amount" : "value");
  if (ofDelivery?.cheaper && ofDelivery.cheaper.currency !== currency) return null;
  const likeTheGoods = (line: TaxedLine): LineTax => {
    if (weights.every((weight) => weight === 0))
      return taxWith(line.value, partsOf(usual, line), usual);
    const parts = shares(line.value, weights);
    const taxes = groups.flatMap(([one], index) => taxInside(parts[index] ?? 0, one?.parts ?? []));
    return { source: null, taxes, noTax: taxes.length ? null : "exempt" };
  };

  const byLine = new Map(
    goods.map(({ line, parts, source }) => [line, taxWith(line.value, parts, source)]),
  );
  return {
    calculator: calculator(goodsNet),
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
