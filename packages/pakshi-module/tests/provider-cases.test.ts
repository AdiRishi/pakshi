import { testPaymentProvider } from "@pakshi/module/testing";
import { kitepay } from "guide:kitepay";
import { PretendKitepay } from "guide:pretend-kitepay";

testPaymentProvider(kitepay, {
  company: () => new PretendKitepay(),
  secrets: {
    KITEPAY_MERCHANT: "1234",
    KITEPAY_KEY: "test_right",
    KITEPAY_NOTICES: "right-notices",
  },
  amounts: [
    { currency: "MUR", minor: 1999, asked: "1999" },
    { currency: "EUR", minor: 500, asked: "500" },
  ],
});
