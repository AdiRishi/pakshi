import { checkoutOf, Connection } from "@repo/payments/provider-cases";
import * as Redacted from "effect/Redacted";

import { make } from "../src/index.ts";
import { account, key, PretendStripe, webhookSecret } from "./pretend-stripe.ts";

export const withKey = (secretKey: string, webhook: string | null = webhookSecret) =>
  make({
    STRIPE_ACCOUNT: Redacted.make(account),
    STRIPE_SECRET_KEY: Redacted.make(secretKey),
    STRIPE_WEBHOOK_SECRET: webhook === null ? null : Redacted.make(webhook),
  });

export const agreement = {
  every: "month",
  amount: { minorUnits: 1200, currency: "GBP" },
  most: { minorUnits: 1500, currency: "GBP" },
  description: "Choir membership, £12 a month",
} as const;

/** A buyer who has paid once and agreed to more. */
export async function member() {
  const stripe = new PretendStripe();
  const provider = withKey(key);
  const connection = new Connection(stripe);
  const { run } = connection;
  const checkout = checkoutOf("GBP", {
    agreement,
    lines: [
      { title: "Choir membership", amount: agreement.amount },
      { title: "Joining fee", amount: { minorUnits: 800, currency: "GBP" } },
    ],
  });
  await run(provider.open(checkout));
  stripe.pay(checkout.id);
  const standing = await run(provider.look(checkout));
  if (standing?.state !== "paid" || !standing.method) throw new Error("The card was not saved.");
  return {
    stripe,
    provider,
    connection,
    run,
    fail: connection.fail,
    payment: standing.reference,
    method: standing.method,
  };
}
