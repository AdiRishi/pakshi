import { expect, it } from "vitest";

import { least, ours, theirs } from "../../src/currencies.ts";

/**
 * From https://docs.stripe.com/currencies, for all countries together. An account can take most of
 * them, and Stripe refuses the others by itself.
 */
const currencies =
  `AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BRL BSD BWP BYN BZD CAD
  CDF CHF CLP CNY COP CRC CVE CZK DJF DKK DOP DZD EGP ETB EUR FJD FKP GBP GEL GIP GMD GNF GTQ GYD
  HKD HNL HTG HUF IDR ILS INR ISK JMD JOD JPY KES KGS KHR KMF KRW KWD KYD KZT LAK LBP LKR LRD LSL
  MAD MDL MGA MKD MMK MNT MOP MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP
  PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SEK SGD SHP SLE SOS SRD STD SZL THB TJS TND TOP TRY
  TTD TWD TZS UAH UGX USD UYU UZS VND VUV WST XAF XCD XCG XOF XPF YER ZAR ZMW`.split(/\s+/u);

it("scales only ISK and UGX by 100 for Stripe charges", () => {
  const others = currencies
    .map((currency) => [currency, theirs({ minorUnits: 1, currency })] as const)
    .filter(([, units]) => units !== 1);
  expect(Object.fromEntries(others)).toEqual({ ISK: 100, UGX: 100 });
});

it("brings Stripe's units back to the same amount, and asks for no less than it takes", () => {
  for (const [minorUnits, currency] of [
    [2599, "GBP"],
    [1250, "KWD"],
    [4999, "JPY"],
    [700, "ISK"],
  ] as const)
    expect(ours(theirs({ minorUnits, currency }), currency)).toEqual({ minorUnits, currency });
  expect(ours(12_350, "ISK").minorUnits).toBe(124);
  expect(["GBP", "DKK", "JPY", "KWD"].map(least)).toEqual([30, 250, 50, 500]);
});
