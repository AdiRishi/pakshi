import { type PaymentProvider, ProviderRefused, type Webhooks } from "@repo/payments/provider";
import { accountOf, isTestAccount } from "@repo/payments/provider-tools";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { stripeApi } from "./api.ts";
import { billing, schedules } from "./billing.ts";
import { charges } from "./charge.ts";
import { checkouts } from "./checkout.ts";
import { least } from "./currencies.ts";
import { webhooks } from "./endpoint.ts";
import { history } from "./history.ts";
import { readNotice } from "./notices.ts";
import { Account } from "./objects.ts";
import { payouts } from "./payouts.ts";
import { refunds } from "./refund.ts";
import { type StripeSettings, settings } from "./settings.ts";

const charging = {
  /**
   * An Indian bank refuses a later charge without a mandate, and Stripe's page can't ask for one:
   * https://docs.stripe.com/india-recurring-payments
   */
  most: (currency: string) => (currency === "INR" ? 0 : null),
  savesForNothing: true,
  takesHours: () => 0,
};
const renewals = { kind: "automatic", ...charging } as const;

/** What is known without the owner's keys. */
export const about = {
  settings,
  /** Pakshi makes the webhook itself. */
  wantsAddress: false,
  renewals: renewals.kind,
  charging,
  schedules,
  least,
  refunds: true,
};

export function make(keys: StripeSettings): PaymentProvider & { readonly webhooks: Webhooks } {
  const api = stripeApi(keys.STRIPE_SECRET_KEY);
  const own = keys.STRIPE_WEBHOOK_SECRET;
  const account = accountOf(keys.STRIPE_ACCOUNT, keys.STRIPE_SECRET_KEY);
  return {
    name: "Stripe",
    account,
    least,
    renewals,
    schedules: billing(api, isTestAccount(account)),
    refunds: about.refunds,
    ...checkouts(api),
    ...charges(api),
    ...refunds(api),
    history: history(api),
    payouts: payouts(api),
    readNotice: (request, webhook) => readNotice(own ?? webhook?.secret ?? null, request),
    asksToReadNotices: false,
    thanks: "",
    webhooks: webhooks(api, own !== null),
    check: Effect.gen(function* () {
      const expected = Redacted.value(keys.STRIPE_ACCOUNT).trim();
      const { id } = yield* api.get("account", Account);
      if (id !== expected)
        return yield* new ProviderRefused({
          message: `STRIPE_SECRET_KEY belongs to ${id}, and STRIPE_ACCOUNT says ${expected}.`,
        });
    }),
  };
}
