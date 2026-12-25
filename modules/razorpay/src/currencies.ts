import { countingIn } from "@repo/payments/provider-tools";

/** From https://razorpay.com/docs/payments/international-payments#supported-currencies */
const withoutDecimals = "BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF".split(
  " ",
);
const withTwoDecimals =
  `AED ALL AMD AUD AWG AZN BAM BBD BDT BGN BMD BND BOB BRL BSD BTN BWP BZD CAD CHF CNY COP CRC CUP
  CVE CZK DKK DOP DZD EGP ETB EUR FJD GBP GHS GIP GMD GTQ GYD HKD HNL HRK HTG HUF IDR ILS INR JMD KES
  KGS KHR KYD KZT LAK LKR LRD LSL MAD MDL MGA MKD MMK MNT MOP MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK
  NPR NZD PEN PGK PHP PKR PLN QAR RON RSD RUB SAR SCR SEK SGD SLL SOS SVC SZL THB TRY TTD TWD TZS UAH
  USD UYU UZS XCD YER ZAR ZMW`.split(/\s+/u);
const withThreeDecimals = "BHD IQD JOD KWD OMR TND".split(" ");

/** Everything but INR works only after Razorpay has turned on international payments. */
export const currencies: readonly string[] = [
  "INR",
  ...[...withoutDecimals, ...withTwoDecimals, ...withThreeDecimals].filter((one) => one !== "INR"),
];

export const { theirs, ours } = countingIn((currency) => {
  if (withoutDecimals.includes(currency)) return 0;
  return withThreeDecimals.includes(currency) ? 3 : 2;
});

/** 1 rupee. Razorpay names no least amount for other currencies and refuses by itself. */
export const least = (currency: string) => (currency === "INR" ? 100 : 1);

/**
 * Up to 15,000 rupees the bank asks nobody. The higher limit for insurance and a few others depends
 * on what the business is, so Pakshi doesn't use it. Later charges work in rupees only.
 * https://razorpay.com/docs/payments/recurring-payments/overview/integrate#afa-limits
 */
export const mostWithoutBuyer = (currency: string) => (currency === "INR" ? 15_000_00 : 0);
