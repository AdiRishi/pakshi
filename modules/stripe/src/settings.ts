import type { SettingsOf, SettingValues } from "@repo/payments/provider-tools";
import type * as Redacted from "effect/Redacted";

/** What the owner has to give to Pakshi, and where they find it. */
export const settings = {
  STRIPE_ACCOUNT: {
    en: "The ID of your Stripe account, which starts with acct_. In Stripe, open Settings, then Account details.",
    fr: "L'identifiant de votre compte Stripe, qui commence par acct_. Dans Stripe, ouvrez Paramètres, puis Informations du compte.",
  },
  STRIPE_SECRET_KEY: {
    en: "A key that starts with rk_ or sk_. In Stripe, open Developers, then API keys, and create a key that can write Checkout Sessions, PaymentIntents, PaymentMethods, Refunds and Webhook Endpoints, and read Customers, SetupIntents, Charges, Disputes and the account.",
    fr: "Une clé qui commence par rk_ ou sk_. Dans Stripe, ouvrez Développeurs, puis Clés API, et créez une clé qui peut écrire Checkout Sessions, PaymentIntents, PaymentMethods, Refunds et Webhook Endpoints, et lire Customers, SetupIntents, Charges, Disputes et le compte.",
  },
} satisfies SettingsOf<"stripe">;

export type StripeSettings = SettingValues<typeof settings> & {
  /** Signs what Stripe sends. Pakshi gets it when it makes the endpoint, or the owner has one. */
  readonly STRIPE_WEBHOOK_SECRET: Redacted.Redacted;
};
