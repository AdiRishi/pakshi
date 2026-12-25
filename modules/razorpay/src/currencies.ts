import { countingIn } from "@repo/payments/provider-tools";

/** From https://razorpay.com/docs/payments/international-payments#supported-currencies */
const withoutDecimals = "BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF".split(
  " ",
);
const withThreeDecimals = "BHD IQD JOD KWD OMR TND".split(" ");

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
