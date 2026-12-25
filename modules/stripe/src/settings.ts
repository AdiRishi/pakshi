import type { ProviderSettings, SettingValues } from "@repo/payments/provider-tools";

/** What a deployment asks for, and where somebody finds it. */
export const settings = {
  STRIPE_ACCOUNT:
    "The ID of your Stripe account, which starts with acct_. In Stripe, open Settings, then Account details.",
  STRIPE_SECRET_KEY:
    "A key that starts with rk_ or sk_. In Stripe, open Developers, then API keys, and create a key that can write Checkout Sessions, PaymentIntents, PaymentMethods, Refunds and Webhook Endpoints, and read Customers, SetupIntents, Charges, Disputes and the account.",
  STRIPE_WEBHOOK_SECRET:
    "The signing secret of the webhook endpoint, which starts with whsec_. Pakshi makes the endpoint and saves this for you when you deploy. For an endpoint of your own, open Developers, then Webhooks.",
} as const satisfies ProviderSettings;

export type StripeSettings = SettingValues<typeof settings>;
