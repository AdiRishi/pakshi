import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  account:
    "L'identifiant de votre compte Stripe, qui commence par acct_. Dans Stripe, ouvrez Paramètres, puis Informations du compte.",
  secretKey:
    "Une clé qui commence par rk_ ou sk_. Dans Stripe, ouvrez Développeurs, puis Clés API, et créez une clé qui peut écrire Checkout Sessions, Customers, PaymentIntents, PaymentMethods, Refunds et Webhook Endpoints, et lire SetupIntents, Charges, Disputes, Balance, Balance Transaction Sources, Payouts et le compte.",
});
