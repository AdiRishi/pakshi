import type { PaymentProvider } from "@pakshi/payment-service";
import { InvalidRelease, type Database } from "@pakshi/runtime";
import { settingPrefix } from "@repo/protocol";
import { sql } from "drizzle-orm";
import * as Effect from "effect/Effect";

import { checkouts } from "./tables.js";
import { testMerchant } from "./test-merchant.js";

/**
 * Stops a release that cannot reach an account with unsettled payments. Without the account,
 * nobody could close an open checkout or learn how a refund or a dispute ended.
 */
export const checkAccounts = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  connected: readonly PaymentProvider[],
) {
  const used = yield* run(
    db.all<{ provider: string; merchant: string; payments: number }>(sql`
      SELECT provider, merchant, count(*) AS payments FROM ${checkouts}
      WHERE provider != ${testMerchant} AND json_extract(terms, '$.quote.amount') > 0
        AND (status = 'pending' OR EXISTS (SELECT 1 FROM payments_refunds r
          WHERE r.checkout_id = ${checkouts.checkoutId} AND r.status = 'pending'))
      GROUP BY provider, merchant ORDER BY provider, merchant`),
  );
  const unreachable = used.find(
    ({ provider, merchant }) =>
      !connected.some((item) => item.provider === provider && item.merchant === merchant),
  );
  if (!unreachable) return;
  const { provider, merchant, payments } = unreachable;
  const fix = connected.some((item) => item.provider === provider)
    ? `Keep the ${settingPrefix(provider)} settings of that account until ${payments === 1 ? "it is" : "they are"}.`
    : `Keep "${provider}" in checkout's providers, after the provider that takes new payments. To roll back, publish a new build of the old code with both providers.`;
  return yield* new InvalidRelease({
    message: `${payments} ${payments === 1 ? "payment" : "payments"} through the "${provider}" account "${merchant}" ${payments === 1 ? "is" : "are"} not settled yet. ${fix} If the provider has not answered for a day, settle ${payments === 1 ? "it" : "them"} by hand in Studio, under Payments.`,
  });
});
