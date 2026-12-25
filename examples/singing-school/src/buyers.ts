import { getRequestHeader } from "@tanstack/react-start/server";
import { refused, type Money } from "pakshi";

import { site } from "./site";

type Pays = "INR" | "GBP";

/** The country of the first purchase decides for good, so that a journey doesn't change a price. */
export async function currencyOfVisitor(): Promise<Pays> {
  const account = await site.accounts.current();
  return account?.paysIn ?? (getRequestHeader("cf-ipcountry") === "IN" ? "INR" : "GBP");
}

export async function requireBuyer() {
  const { id, paysIn: known } = await site.accounts.require();
  if (known) return { id, paysIn: known };
  const paysIn = await currencyOfVisitor();
  await site.accounts.update(id, { paysIn });
  return { id, paysIn };
}

export const inCurrency = (
  currency: Pays,
  { inr, gbp }: { inr: Money<"INR">; gbp: Money<"GBP"> },
) => (currency === "INR" ? inr : gbp);

export const priceOf = (currency: Pays, item: { priceInr: Money<"INR">; priceGbp: Money<"GBP"> }) =>
  inCurrency(currency, { inr: item.priceInr, gbp: item.priceGbp });

/** Where to pay, or what to tell the visitor instead. */
export type Sale = { url: string } | { problem: string };

/** Puts the refusals that a visitor can cause into words, and lets every other error through. */
export async function sell(
  start: () => Promise<{ url: string }>,
  words: { full?: string; duplicate?: string },
): Promise<Sale> {
  try {
    return await start();
  } catch (error) {
    if (words.full && refused(error, "full")) return { problem: words.full };
    if (words.duplicate && refused(error, "duplicate")) return { problem: words.duplicate };
    throw error;
  }
}
