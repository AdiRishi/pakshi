import { getRequestHeader } from "@tanstack/react-start/server";

import { site } from "./site";

export type Pays = "INR" | "GBP";

/** The country of the first purchase decides for good, so that a journey doesn't change a price. */
export async function currencyOfVisitor(): Promise<Pays> {
  const account = await site.accounts.current();
  return (
    (account && (await readChosen(account.id))) ??
    (getRequestHeader("cf-ipcountry") === "IN" ? "INR" : "GBP")
  );
}

/** Asha decides about it, so an account that a page gets doesn’t have it. */
async function readChosen(id: string) {
  const account = await site.system.accounts.get({ id });
  return account?.paysIn ?? null;
}

export interface Buyer {
  readonly id: string;
}

/** What the buyer pays in, from now on. */
export async function settleCurrency({ id }: Buyer): Promise<Pays> {
  const known = await readChosen(id);
  if (known) return known;
  const paysIn = await currencyOfVisitor();
  await site.system.accounts.update(id, { paysIn });
  return paysIn;
}

/** What the visitor has paid for while the bank hasn’t answered, which can take days. */
export async function readWaitingPayment(id: string | null) {
  const payment = id ? await site.payments.get(id) : null;
  return payment?.status === "processing" ? payment.title : null;
}

/**
 * The prices that staff set in Studio. Before they have published them, a price is `null`, and
 * nobody can buy: a page that shows a price fails then, which is better than a lesson for nothing.
 */
export async function readPrices(currency: Pays) {
  const { month, year, lesson } = await site.data.teaching.get({ currency });
  if (!month || !year || !lesson)
    throw new Error("Publish the prices in Studio before anybody buys.");
  return { month, year, lesson };
}
