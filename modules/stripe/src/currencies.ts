import { decimalsOf } from "@repo/definition";
import { countingIn } from "@repo/payments/provider-tools";

/**
 * From https://docs.stripe.com/currencies, for all countries together. An account can take most of
 * them, and Stripe refuses the others by itself.
 */
export const currencies: readonly string[] =
  `AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BRL BSD BWP BYN BZD CAD
  CDF CHF CLP CNY COP CRC CVE CZK DJF DKK DOP DZD EGP ETB EUR FJD FKP GBP GEL GIP GMD GNF GTQ GYD
  HKD HNL HTG HUF IDR ILS INR ISK JMD JOD JPY KES KGS KHR KMF KRW KWD KYD KZT LAK LBP LKR LRD LSL
  MAD MDL MGA MKD MMK MNT MOP MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP
  PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SEK SGD SHP SLE SOS SRD STD SZL THB TJS TND TOP TRY
  TTD TWD TZS UAH UGX USD UYU UZS VND VUV WST XAF XCD XCG XOF XPF YER ZAR ZMW`.split(/\s+/u);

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
  ["AED", 2],
  ["CZK", 15],
  ["DKK", 2.5],
  ["GBP", 0.3],
  ["HKD", 4],
  ["HUF", 175],
  ["JPY", 50],
  ["KRW", 50],
  ["MXN", 10],
  ["MYR", 2],
  ["NOK", 3],
  ["PLN", 2],
  ["RON", 2],
  ["SEK", 3],
  ["THB", 10],
]);

export const least = (currency: string) =>
  Math.ceil((leastPayments.get(currency) ?? 0.5) * 10 ** decimalsOf(currency));
