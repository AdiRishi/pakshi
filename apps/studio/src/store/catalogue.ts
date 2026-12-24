import type {
  CommerceOverview as Overview,
  ShippingRule,
  Stock,
  TaxRule,
  Variant,
} from "@pakshi/staff";

import { displayName } from "../format.ts";

export const maxName = 256;
export const standardTax = "standard";

export interface Region {
  market: string;
  currency: string;
}

export function sameRegion(left: Region, right: Region) {
  return left.market === right.market && left.currency === right.currency;
}

export function regionKey({ market, currency }: Region) {
  return JSON.stringify([market, currency]);
}

/** Short codes such as "uk" read as initials. */
export function marketName(market: string) {
  return /^[a-z]{2,3}$/i.test(market) ? market.toUpperCase() : displayName(market);
}

export function regionName({ market, currency }: Region) {
  return `${marketName(market)}, ${currency}`;
}

export interface RegionRules extends Region {
  tax: TaxRule | undefined;
  shipping: ShippingRule[];
}

/** A region exists as soon as any rule or price names it. */
export function regionsOf({ taxes, shipping, prices, discounts }: Overview): RegionRules[] {
  const regions = new Map<string, Region>();
  for (const { market, currency } of [...taxes, ...shipping, ...prices, ...discounts]) {
    const region = { market, currency };
    regions.set(regionKey(region), region);
  }
  return Array.from(regions.values(), (region) => ({
    ...region,
    tax: taxes.find((rule) => sameRegion(rule, region)),
    shipping: shipping.filter((rule) => sameRegion(rule, region)),
  })).sort((left, right) => regionName(left).localeCompare(regionName(right)));
}

/** The region that staff most likely want to see first. */
export function mainRegion(overview: Overview) {
  const pricesIn = (region: Region) =>
    overview.prices.filter((price) => price.active && sameRegion(price, region)).length;
  return regionsOf(overview).toSorted((left, right) => pricesIn(right) - pricesIn(left))[0];
}

/** Every class that a tax rule or a variant already uses. */
export function taxClasses({ taxes, variants }: Overview) {
  const used = [
    ...taxes.flatMap(({ rates }) => Object.keys(rates)),
    ...variants.map(({ taxClass }) => taxClass),
  ];
  return [...new Set([standardTax, ...used])];
}

export function stockOf({ stock }: Overview, variantId: string): Stock | undefined {
  return stock.find((item) => item.variantId === variantId);
}

export function priceOf({ prices }: Overview, variantId: string, region: Region) {
  return prices.find((price) => price.variantId === variantId && sameRegion(price, region));
}

/** From nothing in the way of a sale to the first thing staff have to fix. */
const saleStates = ["onSale", "soldOut", "untaxed", "unpriced", "hidden"] as const;
export type SaleState = (typeof saleStates)[number];

export function variantState(overview: Overview, variant: Variant, region: Region): SaleState {
  const product = overview.products.find(({ id }) => id === variant.productId);
  if (!product?.active || !variant.active) return "hidden";
  const price = priceOf(overview, variant.id, region);
  if (!price) return "unpriced";
  if (!price.active) return "hidden";
  const tax = overview.taxes.find((rule) => sameRegion(rule, region));
  if (tax?.rates[variant.taxClass] === undefined) return "untaxed";
  const stocked = variant.fulfilment.kind === "access" || stockOf(overview, variant.id)?.available;
  return stocked ? "onSale" : "soldOut";
}

/** A product is as available as its most available variant. */
export function productState(
  overview: Overview,
  productId: string,
  region: Region | undefined,
): SaleState {
  const product = overview.products.find(({ id }) => id === productId);
  if (!product?.active) return "hidden";
  if (!region) return "unpriced";
  const states = overview.variants
    .filter((variant) => variant.productId === productId)
    .map((variant) => variantState(overview, variant, region));
  return saleStates.find((state) => states.includes(state)) ?? "unpriced";
}

/** Site code can refer to an ID, so it stays readable and never changes after the first save. */
export function newId(title: string, taken: readonly { id: string }[]) {
  const base =
    title
      .normalize("NFD")
      .replaceAll(/\p{M}/gu, "")
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, "-")
      .replaceAll(/^-|-$/g, "")
      .slice(0, 64) || crypto.randomUUID();
  const ids = new Set(taken.map(({ id }) => id));
  let id = base;
  for (let count = 2; ids.has(id); count++) id = `${base}-${count}`;
  return id;
}

/** Leaves out characters that people mix up when they read a code aloud. */
const codeAlphabet = "ABCDEFGHJKMNPQRSTVWXYZ0123456789";

export function newGiftCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const characters = Array.from(bytes, (byte) => codeAlphabet.charAt(byte % 32)).join("");
  return characters.replaceAll(/(.{4})(?=.)/g, "$1-");
}

const countryCodes = (() => {
  const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
  const letters = Array.from({ length: 26 }, (_, index) => String.fromCodePoint(65 + index));
  // These name groups or placeholders, and an address can't use them.
  const groups = new Set(["EU", "EZ", "UN", "QO", "XA", "XB", "ZZ"]);
  return letters
    .flatMap((first) => letters.map((second) => first + second))
    .filter(
      (code) =>
        !groups.has(code) &&
        names.of(code) !== undefined &&
        // A retired code, such as DD, resolves to the country that replaced it.
        new Intl.Locale(`und-${code}`).region === code,
    );
})();

export function countryOptions(locale: string) {
  const names = new Intl.DisplayNames([locale], { type: "region" });
  return countryCodes
    .map((code) => ({ code, name: names.of(code) ?? code }))
    .sort((left, right) => left.name.localeCompare(right.name, locale));
}

export function countryName(code: string, locale: string) {
  return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
}
