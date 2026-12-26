import { getRequestHeader } from "@tanstack/react-start/server";
import { refused, type Money } from "pakshi";

import { site } from "./site";

export type Pays = "INR" | "GBP";

/** The country of the first purchase decides for good, so that a journey doesn't change a price. */
export async function currencyOfVisitor(): Promise<Pays> {
  const account = await site.accounts.current();
  return account?.paysIn ?? (getRequestHeader("cf-ipcountry") === "IN" ? "INR" : "GBP");
}

/** What the buyer pays in, from now on. Sends anyone who isn't signed in to the sign-in page. */
export async function settleCurrency(): Promise<Pays> {
  const { id, paysIn: known } = await site.accounts.require();
  if (known) return known;
  const paysIn = await currencyOfVisitor();
  await site.accounts.update(id, { paysIn });
  return paysIn;
}

export const inCurrency = (
  currency: Pays,
  { inr, gbp }: { inr: Money<"INR">; gbp: Money<"GBP"> },
) => (currency === "INR" ? inr : gbp);

export const priceOf = (currency: Pays, item: { priceInr: Money<"INR">; priceGbp: Money<"GBP"> }) =>
  inCurrency(currency, { inr: item.priceInr, gbp: item.priceGbp });

/** What the visitor has paid for while the bank hasn’t answered, which can take days. */
export async function readWaitingPayment(id: string | undefined) {
  const payment = id ? await site.payments.get(id) : null;
  return payment?.status === "processing" ? payment.title : null;
}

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

/**
 * The prices that staff set in Studio. Before they have published them, a price is `null`, and
 * nobody can buy: a page that shows a price fails then, which is better than a lesson for nothing.
 */
export async function readPrices() {
  const { monthInr, monthGbp, yearInr, yearGbp, lessonInr, lessonGbp } =
    await site.data.teaching.get();
  if (!monthInr || !monthGbp || !yearInr || !yearGbp || !lessonInr || !lessonGbp)
    throw new Error("Publish the prices in Studio before anybody buys.");
  return { monthInr, monthGbp, yearInr, yearGbp, lessonInr, lessonGbp };
}
