import { scheduler } from "node:timers/promises";

import { testPaymentProvider } from "@pakshi/module/testing";
import { describe } from "vitest";

import { kitepay } from "./support/kitepay.ts";
import { PretendKitepay } from "./support/pretend-kitepay.ts";

describe("A provider that waits before sending a request", { concurrent: true }, () => {
  const provider = kitepay(async (request) => {
    await scheduler.yield();
    return fetch(request);
  });
  testPaymentProvider(provider, {
    company: () => new PretendKitepay(),
    secrets: {
      KITEPAY_MERCHANT: "1234",
      KITEPAY_KEY: "test_right",
      KITEPAY_NOTICES: "right-notices",
    },
    amounts: [
      { currency: "MUR", minorUnits: 1999, asked: "1999" },
      { currency: "EUR", minorUnits: 500, asked: "500" },
    ],
  });
});
