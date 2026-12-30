import { scheduler } from "node:timers/promises";

import { testPaymentProvider } from "@pakshi/module/testing";
import { afterEach, beforeAll, beforeEach, describe, vi } from "vitest";

import { kitepay } from "./support/kitepay.ts";
import { PretendKitepay } from "./support/pretend-kitepay.ts";

beforeAll(() => {
  const original = globalThis.fetch;
  const offline = async () => {
    throw new Error("A provider request escaped to the network.");
  };
  globalThis.fetch = offline;
  return () => {
    const restored = globalThis.fetch;
    globalThis.fetch = original;
    if (restored !== offline) throw new Error("The provider tests left a fetch stub installed.");
  };
});

beforeEach(() => {
  vi.stubGlobal("fetch", async () => {
    throw new Error("A provider request reached the site's fetch stub.");
  });
});
afterEach(async () => {
  await scheduler.yield();
  vi.unstubAllGlobals();
});

describe("A provider that waits before sending a request", { concurrent: true }, () => {
  const provider = kitepay(async (request) => {
    await scheduler.yield();
    return fetch(request);
  });
  testPaymentProvider(provider, {
    company: () => {
      const company = new PretendKitepay();
      company.refundStatus = "pending";
      return company;
    },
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
