import { InvalidRelease, type Database } from "@pakshi/runtime";
import { inArray, sql } from "drizzle-orm";
import * as Effect from "effect/Effect";

import { modulesFor } from "./delivery.js";
import { checkouts } from "./tables.js";

/** Purchases that wait for a payment or can still get one, or for what was bought, or for a refund. */
export const unfinished = `SELECT checkout_id FROM payments_checkouts c
  WHERE status = 'pending' OR (status = 'expired' AND late_until > unixepoch() * 1000)
    OR outstanding = 1 OR EXISTS (SELECT 1 FROM payments_refunds r
    WHERE r.checkout_id = c.checkout_id AND r.status = 'pending')`;

const list = new Intl.ListFormat("en");

/** Stops a release that lacks a module which an unfinished purchase needs. */
export const checkPurchases = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  has: (module: string) => boolean,
) {
  const rows = yield* run(
    db
      .select({ id: checkouts.checkoutId, terms: checkouts.terms })
      .from(checkouts)
      .where(inArray(checkouts.checkoutId, sql`(${sql.raw(unfinished)})`)),
  );
  const missing = new Set<string>();
  const waiting = rows.filter(({ terms }) => {
    const absent = modulesFor(terms).filter((name) => !has(name));
    for (const name of absent) missing.add(name);
    return absent.length > 0;
  });
  if (!waiting.length) return;
  return yield* new InvalidRelease({
    message: `Keep ${list.format(missing)} until these purchases are finished: ${waiting.map(({ id }) => id).join(", ")}. An unpaid checkout closes after 35 minutes, but at some providers a buyer can still pay it for four more days. Finish the others and any pending refunds in Studio, then try again.`,
  });
});
