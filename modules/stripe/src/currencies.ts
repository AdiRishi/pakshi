import { wholeOf } from "@repo/definition/numbers";
import { exact } from "@repo/definition/numbers/server";
import { countingIn } from "@repo/payments/provider-tools";

/**
 * https://docs.stripe.com/currencies#zero-decimal. UGX is on that list too, but the special cases
 * below it say that 5 shillings are 500, as they do for ISK.
 */
const withoutDecimals = new Set(
  "BIF CLP DJF GNF JPY KMF KRW MGA PYG RWF VND VUV XAF XOF XPF".split(" "),
);
const withThreeDecimals = new Set("BHD JOD KWD OMR TND".split(" "));

export const { theirs, ours } = countingIn((currency) => {
  if (withoutDecimals.has(currency)) return 0;
  return withThreeDecimals.has(currency) ? 3 : 2;
});

/**
 * The least that a bank account in this currency can take, in whole units:
 * https://docs.stripe.com/currencies#minimum-and-maximum-charge-amounts. Stripe converts other
 * currencies to the account's, so it can still refuse a small amount.
 */
const leastPayments = new Map([
  ["AED", "2"],
  ["CZK", "15"],
  ["DKK", "2.5"],
  ["GBP", "0.3"],
  ["HKD", "4"],
  ["HUF", "175"],
  ["JPY", "50"],
  ["KRW", "50"],
  ["MXN", "10"],
  ["MYR", "2"],
  ["NOK", "3"],
  ["PLN", "2"],
  ["RON", "2"],
  ["SEK", "3"],
  ["THB", "10"],
]);

export const least = (currency: string) =>
  exact(leastPayments.get(currency) ?? "0.5")
    .times(wholeOf(currency))
    .rounded("up").units;
