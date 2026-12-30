import { getRequestHeader } from "@tanstack/react-start/server";
import { currentOption } from "pakshi";

import { currencies, site } from "./site";

export type Pays = (typeof currencies)[number];

/**
 * What somebody pays in who has never bought anything. The country of the first purchase decides for
 * good, so that a journey doesn't change a price: Pakshi then reads prices in `paysIn`.
 */
export const currencyOfCountry = (): Pays =>
  getRequestHeader("cf-ipcountry") === "IN" ? "INR" : "GBP";

export interface Buyer {
  readonly id: string;
}

/** What the buyer pays in, from now on. */
export async function settleCurrency({ id }: Buyer): Promise<Pays> {
  // Asha decides about it, so an account that a page gets doesn’t have it.
  const account = await site.system.accounts.get({ id });
  if (account?.paysIn) {
    const currency = currentOption(currencies, account.paysIn);
    if (!currency) throw new Error("Ask the school to update the currency on this account.");
    return currency;
  }
  const paysIn = currencyOfCountry();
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
