import type { Locale } from "./locale.ts";

const region = { en: "en-GB", fr: "fr-FR" } satisfies Record<Locale, string>;

/** The shop prices everything in pounds, so an amount is always in pence. */
export function formatMoney(pence: number, locale: Locale) {
  return new Intl.NumberFormat(region[locale], {
    style: "currency",
    currency: "GBP",
    currencyDisplay: "narrowSymbol",
    trailingZeroDisplay: "stripIfInteger",
  }).format(pence / 100);
}
