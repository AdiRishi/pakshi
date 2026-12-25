import type { TaxEntry, WhyNoTax } from "@repo/invoices/rules";

import { MILLION, mulDiv, sum } from "./money.ts";

/** One named part of a rate, such as CGST at 2.5%. */
export interface TaxPart {
  readonly name: string;
  readonly ppm: number;
}

/** A rate that staff keep in Studio. Dates are days, as in "2025-09-22". */
export interface TaxRate {
  readonly country: string;
  /** A state or province, or `null` for the whole country. */
  readonly region: string | null;
  readonly taxClass: string;
  /** A zero rate is one part of 0%. No part at all means that the class is exempt. */
  readonly parts: readonly TaxPart[];
  /** Only for a piece whose price without tax is at most this, as India's 5% on clothes. */
  readonly unitNetUpTo: number | null;
  /** Whether the buyer has to be in the seller's own region, as for CGST with SGST. */
  readonly applies: "any" | "same_region" | "other_region";
  readonly from: string;
  readonly until: string | null;
}

export interface Place {
  readonly country: string;
  readonly region: string | null;
}

/** One place where a registration collects tax. */
export interface Collects {
  /** A country, as in "FR", or one region, as in "US-WA". */
  readonly place: string;
  /** Whose rates count there. A small shop in Berlin charges Germany's rates in France. */
  readonly ratesOf: Place;
  /**
   * Only while the goods of the order are worth at most this, without their delivery. Above it the
   * buyer pays the tax at the border, as in the UK above £135.
   */
  readonly goodsUpTo: number | null;
  /** The number that the business has there, if it is another one than the issuer's. */
  readonly taxNumber: string | null;
}

/** Who issues the invoice: the registration of the place that the goods leave from. */
export interface Issuer extends Place {
  readonly id: string;
  readonly taxNumber: string;
  readonly collects: readonly Collects[];
}

/** Whose rates count for goods that an issuer sends to a place, or why there is no tax. */
export function collectsAt(
  issuer: Issuer,
  to: Place,
  goods: number,
): Collects | Extract<WhyNoTax, "export" | "not_registered"> {
  const row =
    issuer.collects.find((one) => one.place === `${to.country}-${to.region}`) ??
    issuer.collects.find((one) => one.place === to.country);
  if (row && (row.goodsUpTo === null || goods <= row.goodsUpTo)) return row;
  return to.country === issuer.country ? "not_registered" : "export";
}

const ppmOf = (parts: readonly TaxPart[]) => sum(parts.map((part) => part.ppm));

/**
 * The rate for one piece, or `null` if staff keep none for it. A rate for the region comes before
 * one for the country. Among those, the one with the lowest limit that the piece is under wins, so a
 * sale price can move a garment from 18% to 5%. The limit is compared with the price without that
 * rate's own tax.
 */
export function rateFor(
  rates: readonly TaxRate[],
  sale: {
    /** Where the goods leave from, and whose rates count where they go. */
    readonly from: Place;
    readonly ratesOf: Place;
    /** The buyer's region, if the rates are those of the buyer's country. */
    readonly to: Place;
    readonly taxClass: string;
    readonly on: string;
    /** What all pieces of the line cost after discounts, and how many there are. */
    readonly value: number;
    readonly quantity: number;
    readonly includesTax: boolean;
  },
): TaxRate | null {
  const region =
    sale.ratesOf.region ?? (sale.ratesOf.country === sale.to.country ? sale.to.region : null);
  const sameRegion = sale.from.country === sale.ratesOf.country && sale.from.region === region;
  const fits = rates.filter(
    (one) =>
      one.country === sale.ratesOf.country &&
      (one.region === null || one.region === region) &&
      one.taxClass === sale.taxClass &&
      one.from <= sale.on &&
      (one.until === null || sale.on < one.until) &&
      (one.applies === "any" || (one.applies === "same_region") === sameRegion),
  );
  const ofRegion = fits.some((one) => one.region !== null)
    ? fits.filter((one) => one.region !== null)
    : fits;
  const byLimit = ofRegion.toSorted(
    (a, b) => (a.unitNetUpTo ?? Infinity) - (b.unitNetUpTo ?? Infinity),
  );
  const under = (one: TaxRate) => {
    if (one.unitNetUpTo === null) return true;
    const withTax = sale.includesTax ? MILLION + ppmOf(one.parts) : MILLION;
    // value / quantity / (1 + rate) <= limit, without a division.
    return (
      BigInt(sale.value) * BigInt(MILLION) <=
      BigInt(one.unitNetUpTo) * BigInt(sale.quantity) * BigInt(withTax)
    );
  };
  return byLimit.find(under) ?? null;
}

/**
 * The tax on an amount. Each part is rounded by itself, so two equal parts are always equal, as CGST
 * and SGST must be. With tax in the price, what is left after all parts is the price without tax.
 */
export function taxOn(base: number, parts: readonly TaxPart[], includesTax: boolean): TaxEntry[] {
  const divisor = includesTax ? MILLION + ppmOf(parts) : MILLION;
  return parts.map(({ name, ppm }) => ({ name, ppm, base, amount: mulDiv(base, ppm, divisor) }));
}
