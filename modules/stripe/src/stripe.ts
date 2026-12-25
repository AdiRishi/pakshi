import { type PaymentProvider, ProviderRefused, type Webhooks } from "@repo/payments/provider";
import { accountOf } from "@repo/payments/provider-tools";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { stripeApi } from "./api.ts";
import { charges } from "./charge.ts";
import { checkouts } from "./checkout.ts";
import { currencies, least } from "./currencies.ts";
import { webhooks } from "./endpoint.ts";
import { history } from "./history.ts";
import { readNotice } from "./notices.ts";
import { Account } from "./objects.ts";
import { refunds } from "./refund.ts";
import type { StripeSettings } from "./settings.ts";

export function make(settings: StripeSettings): PaymentProvider & { readonly webhooks: Webhooks } {
  const api = stripeApi(settings.STRIPE_SECRET_KEY);
  const own = settings.STRIPE_WEBHOOK_SECRET;
  return {
    name: "Stripe",
    account: accountOf(settings.STRIPE_ACCOUNT, settings.STRIPE_SECRET_KEY),
    currencies,
    least,
    renewals: {
      kind: "automatic",
      /**
       * An Indian bank refuses a later charge without a mandate, and Stripe's page can't ask for one:
       * https://docs.stripe.com/india-recurring-payments
       */
      most: (currency) => (currency === "INR" ? 0 : null),
      savesForNothing: true,
      takesHours: () => 0,
    },
    refunds: true,
    ...checkouts(api),
    ...charges(api),
    ...refunds(api),
    history: history(api),
    readNotice: (request, webhook) => readNotice(own ?? webhook?.secret ?? null, request),
    asksToReadNotices: false,
    thanks: "",
    webhooks: webhooks(api, own !== null),
    check: Effect.gen(function* () {
      const account = Redacted.value(settings.STRIPE_ACCOUNT).trim();
      const { id } = yield* api.get("account", Account);
      if (id !== account)
        return yield* new ProviderRefused({
          message: `STRIPE_SECRET_KEY belongs to ${id}, and STRIPE_ACCOUNT says ${account}.`,
        });
    }),
  };
}
