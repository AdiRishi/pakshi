import { mandateMethods, type PaymentProvider } from "@repo/payments/provider";
import { accountOf } from "@repo/payments/provider-tools";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { razorpayApi } from "./api.ts";
import { charges } from "./charge.ts";
import { checkouts } from "./checkout.ts";
import { least, mostWithoutBuyer } from "./currencies.ts";
import { history } from "./history.ts";
import { mandates, mandateYears } from "./mandates.ts";
import { readNotice } from "./notices.ts";
import { Orders } from "./objects.ts";
import { orders } from "./orders.ts";
import { payouts } from "./payouts.ts";
import { refunds } from "./refund.ts";
import { type RazorpaySettings, settings } from "./settings.ts";

const authorization = {
  mandateMethods,
  mandateYears,
  most: mostWithoutBuyer,
  // The first payment of a mandate is at least ₹1.
  savesForNothing: false,
};
const renewals: PaymentProvider["renewals"] = {
  kind: "automatic",
  ...authorization,
  /**
   * 36 hours and 5 minutes for a card and 25 hours for UPI, after the bank has told the buyer:
   * https://razorpay.com/docs/api/payments/recurring-payments/cards/create-subsequent-payments
   */
  takesHours: () => 37,
};

/** What is known without the owner's keys. */
export const about = {
  settings,
  /** Pakshi has no way to give it the address for notices. */
  wantsAddress: true,
  renewals: renewals.kind,
  authorization,
  refunds: true,
};

/** Nobody has tried this with a real account. It follows the documentation of 25 December 2026. */
export function make(keys: RazorpaySettings): PaymentProvider {
  const merchant = Redacted.value(keys.RAZORPAY_ACCOUNT).trim().replace(/^acc_/u, "");
  const api = razorpayApi(keys.RAZORPAY_KEY_ID, keys.RAZORPAY_KEY_SECRET);
  const order = orders(api);
  const mandate = mandates(api);
  return {
    name: "Razorpay",
    account: accountOf(Redacted.make(merchant), keys.RAZORPAY_KEY_ID),
    least,
    renewals,
    refunds: about.refunds,
    ...checkouts(api, keys.RAZORPAY_KEY_ID, order, mandate),
    ...charges(api, order, mandate),
    ...refunds(api),
    history: history(api),
    payouts: payouts(api),
    readNotice: (request) => readNotice(keys.RAZORPAY_WEBHOOK_SECRET, merchant, request),
    asksToReadNotices: false,
    thanks: "",
    // Razorpay doesn't say whose key it is, so this can't compare the account.
    check: Effect.asVoid(api.get("orders", Orders, { count: 1 })),
  };
}
