import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const fr = translation<typeof en>()({
  account:
    "L'identifiant de votre compte Stripe, qui commence par acct_. Dans Stripe, ouvrez Paramètres, puis Informations du compte.",
  secretKey:
    "Dans Stripe, ouvrez Développeurs, puis Clés API. Utilisez une clé commençant par rk_ ou sk_. Autorisez l'écriture pour Checkout Sessions, Customers, PaymentIntents, PaymentMethods, Refunds et Webhook Endpoints. Autorisez la lecture pour SetupIntents, Charges, Disputes, Balance, Balance Transaction Sources, Payouts et le compte. Pour Stripe Billing, autorisez aussi Pakshi à créer des produits, à créer et résilier des abonnements, à consulter les factures et leurs paiements et à annuler les factures de renouvellement impayées.",
});
