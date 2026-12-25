import type { ProviderSettings, SettingValues } from "@repo/payments/provider-tools";

/** What a deployment asks for, and where somebody finds it. */
export const settings = {
  STRIPE_ACCOUNT: {
    en: "The ID of your Stripe account, which starts with acct_. In Stripe, open Settings, then Account details.",
    fr: "L'identifiant de votre compte Stripe, qui commence par acct_. Dans Stripe, ouvrez Paramètres, puis Informations du compte.",
  },
  STRIPE_SECRET_KEY: {
    en: "A key that starts with rk_ or sk_. In Stripe, open Developers, then API keys, and create a key that can write Checkout Sessions, PaymentIntents, PaymentMethods, Refunds and Webhook Endpoints, and read Customers, SetupIntents, Charges, Disputes and the account.",
    fr: "Une clé qui commence par rk_ ou sk_. Dans Stripe, ouvrez Développeurs, puis Clés API, et créez une clé qui peut écrire Checkout Sessions, PaymentIntents, PaymentMethods, Refunds et Webhook Endpoints, et lire Customers, SetupIntents, Charges, Disputes et le compte.",
  },
  STRIPE_WEBHOOK_SECRET: {
    en: "The signing secret of the webhook endpoint, which starts with whsec_. Pakshi makes the endpoint and saves this for you when you deploy. For an endpoint of your own, open Developers, then Webhooks.",
    fr: "Le secret de signature du webhook, qui commence par whsec_. Pakshi crée le webhook et garde ce secret pour vous au déploiement. Pour un webhook à vous, ouvrez Développeurs, puis Webhooks.",
  },
} as const satisfies ProviderSettings;

export type StripeSettings = SettingValues<typeof settings>;
