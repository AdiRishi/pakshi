import { expect, it } from "vitest";

import { theirs } from "../../src/currencies.ts";

/** Those that Razorpay counts in hundredths, from the same list as in `src/currencies.ts`. */
const withTwoDecimals =
  `AED ALL AMD AUD AWG AZN BAM BBD BDT BGN BMD BND BOB BRL BSD BTN BWP BZD CAD CHF CNY COP CRC CUP
  CVE CZK DKK DOP DZD EGP ETB EUR FJD GBP GHS GIP GMD GTQ GYD HKD HNL HRK HTG HUF IDR ILS INR JMD KES
  KGS KHR KYD KZT LAK LKR LRD LSL MAD MDL MGA MKD MMK MNT MOP MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK
  NPR NZD PEN PGK PHP PKR PLN QAR RON RSD RUB SAR SCR SEK SGD SLL SOS SVC SZL THB TRY TTD TWD TZS UAH
  USD UYU UZS XCD YER ZAR ZMW`.split(/\s+/u);

it("scales only MGA by 100 among the currencies Razorpay counts in hundredths", () => {
  const others = withTwoDecimals
    .map((currency) => [currency, theirs({ minorUnits: 1, currency })] as const)
    .filter(([, units]) => units !== 1);
  expect(Object.fromEntries(others)).toEqual({ MGA: 100 });
});
