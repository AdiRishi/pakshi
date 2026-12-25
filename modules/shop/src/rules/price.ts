import { byRate, taxTotal, type TaxEntry, type WhyNoTax } from "@repo/invoices/rules";

import { shares, sum } from "./money.ts";
import { givesFreeDelivery, takenOff, type Promotion } from "./promotions.ts";
import {
  collectsAt,
  rateFor,
  taxOn,
  type Issuer,
  type Place,
  type TaxPart,
  type TaxRate,
} from "./tax.ts";

/*
 * What an order costs.
 *
 * 1. A thing costs its price times its quantity. Promotions take their part off, shared between the
 *    things by what they cost, so each line has one amount that the buyer sees.
 * 2. Delivery and a fee for the way to pay are lines too, with a quantity of one.
 * 3. Tax is worked out for each line after its discounts, and rounded once for each line.
 * 4. Delivery and fees are taxed like the goods that they come with, in the same proportions, unless
 *    the charge has a tax class of its own.
 * 5. In a market with tax in its prices, a line's `value` is what the buyer pays for it, and the tax
 *    is inside. In the others, the tax comes on top.
 * 6. A line without a rate has no price. The checkout stops, and staff are told which rate is missing.
 */

/** A thing that somebody wants, with the price that was found for it. */
export interface Wanted {
  readonly id: string;
  readonly variantId: string;
  readonly productId: string;
  readonly title: string;
  readonly quantity: number;
  readonly unitPrice: number;
  /** The price came from a sale. */
  readonly onSale: boolean;
  readonly taxClass: string;
  readonly tags: readonly string[];
  readonly categories: readonly string[];
  /** Sold like goods, but it is money for later, so it has no tax, no discount and no parcel. */
  readonly giftCard: boolean;
}

export interface Charge {
  readonly id: string;
  readonly kind: "delivery" | "fee";
  readonly title: string;
  readonly amount: number;
  /** `null` taxes it like the goods in the order. */
  readonly taxClass: string | null;
}

export interface PricedLine {
  readonly id: string;
  readonly kind: "item" | "delivery" | "fee";
  readonly variantId: string | null;
  readonly productId: string | null;
  readonly title: string;
  readonly quantity: number;
  readonly unitPrice: number;
  /** Before discounts. */
  readonly amount: number;
  readonly discounts: readonly { readonly promotionId: string; readonly amount: number }[];
  /** After discounts, in the terms of the market's prices. */
  readonly value: number;
  /** `null` for a delivery or a fee that is taxed like the goods. */
  readonly taxClass: string | null;
  readonly giftCard: boolean;
  readonly taxes: readonly TaxEntry[];
  readonly noTax: WhyNoTax | null;
}

/** How tax is found: from the rates that staff keep, or from what a tax service answered. */
export type TaxRule =
  | {
      readonly by: "rates";
      readonly rates: readonly TaxRate[];
      /** The registration of the place that sends. */
      readonly issuer: Issuer;
      readonly to: Place;
      readonly on: string;
      /** The buyer is a business that accounts for the tax itself. It counts only in another country than the sender's. */
      readonly reverseCharge: boolean;
    }
  | { readonly by: "service"; readonly answer: ReadonlyMap<string, readonly TaxEntry[]> };

type Untaxed = Omit<PricedLine, "taxes" | "noTax">;

/** The discount that makes a cash total a whole number of `cashUnit`, as a courier collects it. */
const ROUNDING = "rounding";

const discountable = (lines: readonly Untaxed[]) =>
  lines.filter((line) => line.kind === "item" && !line.giftCard);

/** The lines after promotions, before tax. A tax service is asked about these. */
export function discounted(
  items: readonly Wanted[],
  promotions: readonly Promotion[],
  charges: readonly Charge[],
): Untaxed[] {
  const things = items.map((item) => ({ ...item, value: item.unitPrice * item.quantity }));
  const taken = takenOff(things, promotions);
  const lines = things.map((thing, index): Untaxed => {
    const discounts = taken.flatMap(({ promotionId, amounts }) =>
      amounts[index] ? [{ promotionId, amount: amounts[index] }] : [],
    );
    return {
      id: thing.id,
      kind: "item",
      variantId: thing.variantId,
      productId: thing.productId,
      title: thing.title,
      quantity: thing.quantity,
      unitPrice: thing.unitPrice,
      amount: thing.value,
      discounts,
      value: thing.value - sum(discounts.map((discount) => discount.amount)),
      taxClass: thing.taxClass,
      giftCard: thing.giftCard,
    };
  });
  const subtotal = sum(discountable(lines).map((line) => line.value));
  const free = promotions.find((one) => givesFreeDelivery([one], subtotal));
  return [
    ...lines,
    ...charges.map((charge): Untaxed => {
      const off =
        charge.kind === "delivery" && free && charge.amount > 0
          ? [{ promotionId: free.id, amount: charge.amount }]
          : [];
      return {
        id: charge.id,
        kind: charge.kind,
        variantId: null,
        productId: null,
        title: charge.title,
        quantity: 1,
        unitPrice: charge.amount,
        amount: charge.amount,
        discounts: off,
        value: off.length ? 0 : charge.amount,
        taxClass: charge.taxClass,
        giftCard: false,
      };
    }),
  ];
}

/** Takes the odd units off a total that is paid in cash, shared between the lines like a discount. A gift card keeps its price. */
function roundedDown(lines: readonly Untaxed[], cashUnit: number): Untaxed[] {
  const odd = sum(lines.map((line) => line.value)) % cashUnit;
  const weights = lines.map((line) => (line.giftCard ? 0 : line.value));
  if (odd === 0 || sum(weights) < odd) return [...lines];
  const off = shares(odd, weights);
  return lines.map((line, index) => {
    const amount = off[index] ?? 0;
    return amount
      ? {
          ...line,
          discounts: [...line.discounts, { promotionId: ROUNDING, amount }],
          value: line.value - amount,
        }
      : line;
  });
}

const sameParts = (taxes: readonly TaxPart[]) =>
  taxes.map((tax) => `${tax.name}@${tax.ppm}`).join("+");

export interface MissingRate {
  readonly lineId: string;
  readonly taxClass: string;
}

/** Adds the tax to each line. `missing` names the lines that have no rate: such an order isn't sold. */
export function taxed(lines: readonly Untaxed[], rule: TaxRule, includesTax: boolean) {
  const missing: MissingRate[] = [];
  const finish = (
    line: Untaxed,
    taxes: readonly TaxEntry[],
    noTax: WhyNoTax | null,
  ): PricedLine => ({ ...line, taxes, noTax });
  const lacks = (line: Untaxed, taxClass: string) => {
    missing.push({ lineId: line.id, taxClass });
    return finish(line, [], null);
  };
  if (rule.by === "service") {
    const priced = lines.map((line) => {
      if (line.giftCard) return finish(line, [], "voucher");
      const answer = rule.answer.get(line.id);
      return answer ? finish(line, answer, null) : lacks(line, line.taxClass ?? "delivery");
    });
    return { lines: priced, missing };
  }

  const { issuer, to } = rule;
  const goods = discountable(lines);
  const collects = collectsAt(issuer, to, sum(goods.map((line) => line.value)));
  const rated = (line: Untaxed, taxClass: string): PricedLine => {
    if (line.giftCard) return finish(line, [], "voucher");
    if (collects === "export" || collects === "not_registered") return finish(line, [], collects);
    const found = rateFor(rule.rates, {
      from: issuer,
      ratesOf: collects.ratesOf,
      to,
      taxClass,
      on: rule.on,
      value: line.value,
      quantity: line.quantity,
      includesTax,
    });
    if (!found) return lacks(line, taxClass);
    return found.parts.length
      ? finish(line, taxOn(line.value, found.parts, includesTax), null)
      : finish(line, [], "exempt");
  };
  const taxedGoods = goods.map((line) => rated(line, line.taxClass ?? "standard"));
  const groups = [...new Set(taxedGoods.map((line) => sameParts(line.taxes)))];
  const weigh = (by: "value" | "amount") =>
    groups.map((group) =>
      sum(taxedGoods.filter((line) => sameParts(line.taxes) === group).map((line) => line[by])),
    );
  // Goods that a discount made free still say how their delivery is taxed.
  const weights = sum(weigh("value")) > 0 ? weigh("value") : weigh("amount");

  const likeTheGoods = (line: Untaxed): PricedLine => {
    if (collects === "export" || collects === "not_registered") return finish(line, [], collects);
    if (sum(weights) === 0) return rated(line, "standard");
    const parts = shares(line.value, weights);
    const taxes = groups.flatMap((group, index) => {
      const like = taxedGoods.find((one) => sameParts(one.taxes) === group);
      return like ? taxOn(parts[index] ?? 0, like.taxes, includesTax) : [];
    });
    return finish(line, taxes, null);
  };
  const all = lines.map((line) => {
    if (line.kind === "item")
      return (
        taxedGoods.find((one) => one.id === line.id) ?? rated(line, line.taxClass ?? "standard")
      );
    return line.taxClass === null ? likeTheGoods(line) : rated(line, line.taxClass);
  });
  if (!rule.reverseCharge || to.country === issuer.country) return { lines: all, missing };
  // The buyer accounts for the tax, so it leaves the price that included it.
  const without = all.map((line): PricedLine =>
    line.noTax
      ? line
      : {
          ...line,
          value: includesTax ? line.value - taxTotal(line.taxes) : line.value,
          taxes: [],
          noTax: "reverse_charge",
        },
  );
  return { lines: without, missing };
}

export interface Totals {
  /** The things before discounts. */
  readonly subtotal: number;
  readonly discount: number;
  readonly delivery: number;
  readonly fee: number;
  /** Tax that left a price which included it, because the buyer accounts for it. */
  readonly taxRemoved: number;
  /** One line for each rate, as in "CGST 2.5%". `base` is what it was worked out from. */
  readonly tax: readonly TaxEntry[];
  /** What the buyer pays. */
  readonly total: number;
}

export function totalsOf(lines: readonly PricedLine[], includesTax: boolean): Totals {
  const of = (kind: PricedLine["kind"]) =>
    sum(lines.filter((line) => line.kind === kind).map((line) => line.amount));
  const tax = byRate(lines.flatMap((line) => line.taxes));
  const values = sum(lines.map((line) => line.value));
  const discount = sum(lines.flatMap((line) => line.discounts.map((one) => one.amount)));
  const before = of("item") + of("delivery") + of("fee") - discount;
  return {
    subtotal: of("item"),
    discount,
    delivery: of("delivery"),
    fee: of("fee"),
    taxRemoved: before - values,
    tax,
    total: values + (includesTax ? 0 : taxTotal(tax)),
  };
}

/**
 * Promotions and tax in one step, for a market whose rates staff keep. `cashUnit` is the smallest
 * amount that the way to pay takes, such as a whole rupee. It counts where prices include tax.
 */
export const priceOrder = (
  order: {
    readonly items: readonly Wanted[];
    readonly promotions: readonly Promotion[];
    readonly charges: readonly Charge[];
    readonly cashUnit?: number;
  },
  rule: TaxRule,
  includesTax: boolean,
) => {
  const before = discounted(order.items, order.promotions, order.charges);
  const { lines, missing } = taxed(
    order.cashUnit && includesTax ? roundedDown(before, order.cashUnit) : before,
    rule,
    includesTax,
  );
  return { lines, totals: totalsOf(lines, includesTax), missing };
};
