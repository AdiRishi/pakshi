import type { KnownCheckout, PaymentAccount, PaymentProvider } from "@pakshi/payment-service";
import { InvalidRelease, type Database } from "@pakshi/runtime";
import { settingPrefix } from "@repo/protocol";
import { sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { checkouts } from "./tables.js";
import { testMerchant } from "./test-merchant.js";

interface Used {
  readonly provider: string;
  readonly merchant: string;
  /** How many payments are not settled, and how many of those are late ones. */
  readonly payments: number;
  readonly late: number;
  readonly lateUntil: number | null;
}

/**
 * Stops a release that cannot reach an account with unsettled payments. Without the account,
 * nobody could close an open checkout or learn how a refund or a dispute ended.
 */
export const checkAccounts = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  connected: readonly PaymentProvider[],
) {
  const late = sql`(status = 'expired' AND late_until > ${yield* Clock.currentTimeMillis})`;
  const used = yield* run(
    db.all<Used>(sql`
      SELECT provider, merchant, count(*) AS payments,
        count(*) FILTER (WHERE ${late}) AS late, max(late_until) FILTER (WHERE ${late}) AS lateUntil
      FROM ${checkouts}
      WHERE provider != ${testMerchant} AND json_extract(terms, '$.quote.amount') > 0
        AND (status = 'pending' OR ${late} OR EXISTS (SELECT 1 FROM payments_refunds r
          WHERE r.checkout_id = ${checkouts.checkoutId} AND r.status = 'pending'))
      GROUP BY provider, merchant ORDER BY provider, merchant`),
  );
  const unreachable = used.find(
    ({ provider, merchant }) =>
      !connected.some((item) => item.provider === provider && item.merchant === merchant),
  );
  if (!unreachable) return;
  const { provider, merchant, payments, late: expired, lateUntil } = unreachable;
  const fix = connected.some((item) => item.provider === provider)
    ? `Set the ID and the keys of that account as ${settingPrefix(provider)}OLD_MERCHANT and so on until ${payments === 1 ? "it is" : "they are"}.`
    : `Keep "${provider}" in checkout's providers, after the provider that takes new payments. To roll back, publish a new build of the old code with both providers.`;
  const wait = lateUntil
    ? ` A buyer can still pay an expired checkout until ${new Date(lateUntil).toISOString()}.`
    : "";
  const settle =
    payments > expired
      ? ` If the provider has not answered for a day, settle ${expired ? "the others" : payments === 1 ? "it" : "them"} by hand in Studio, under Payments.`
      : "";
  return yield* new InvalidRelease({
    message: `${payments} ${payments === 1 ? "payment" : "payments"} through the "${provider}" account "${merchant}" ${payments === 1 ? "is" : "are"} not settled yet. ${fix}${wait}${settle}`,
  });
});

/**
 * Tries each account whose settings the operator gives with this release, or whose provider the
 * live release does not use. The others work already, and a provider that is down must not stop a
 * release that has nothing to do with it.
 */
export const tryAccounts = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  connected: readonly PaymentAccount[],
  { given, working }: { readonly given: readonly string[]; readonly working: readonly string[] },
) {
  for (const [index, { adapter, settings }] of connected.entries()) {
    const { provider, merchant } = adapter;
    const prefix = settingPrefix(provider);
    // The first account of a provider takes new payments.
    const older = connected.findIndex((item) => item.adapter.provider === provider) < index;
    const names = settings.filter((name) => given.includes(prefix + name));
    if (!names.length && working.includes(provider)) continue;
    // An older account keeps its name, so its keys must always read its own checkouts.
    const moves = names.includes("MERCHANT");
    // Whoever sets an ID with all its keys can correct a wrong ID that already took a payment.
    const believed = moves && names.length === settings.length;
    const [latest = null] = believed
      ? []
      : yield* run(
          db.all<KnownCheckout>(sql`
            SELECT merchant, session_id AS sessionId,
              json_extract(terms, '$.presentation') AS presentation FROM ${checkouts}
            WHERE provider = ${provider} AND (${moves} OR merchant = ${merchant})
              AND session_id IS NOT NULL AND json_extract(terms, '$.quote.amount') > 0
            ORDER BY created_at DESC LIMIT 1`),
        );
    yield* Effect.tryPromise({
      try: () => adapter.check(latest),
      catch: () =>
        new InvalidRelease({
          message: `The provider "${provider}" did not confirm the account "${merchant}". Check the ${prefix}${older ? "OLD_" : ""} settings${moves && !believed ? ", and set all of them together with a new account ID" : ""}. If the provider is down, try again later. The site keeps the settings it had.`,
        }),
    });
  }
});
