import { testPaymentProvider } from "@pakshi/module/testing";

import { kitepay } from "./support/kitepay.ts";
import { PretendKitepay } from "./support/pretend-kitepay.ts";

testPaymentProvider(
  kitepay((request) => fetch(request)),
  {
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
  },
);
