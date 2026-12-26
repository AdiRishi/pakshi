import { Access } from "@repo/access";
import * as Effect from "effect/Effect";

import { covers, opensOf, type Opens } from "../rules/opens.ts";
import type { Sale } from "../rules/purchase.ts";
import { Books } from "./books.ts";
import type { Subscription } from "./rows.ts";

/** What says whether two sales are of the same thing. */
type Sold = Pick<Sale, "opens" | "for" | "once" | "every" | "times"> & {
  readonly creates: readonly unknown[];
};

/** The plans of an account with which it pays for something in parts, and that charge the next one. */
const plansInParts = Effect.fnUntraced(function* (
  whose:
    | { readonly accountId: string | null }
    | { readonly for: NonNullable<Sale["for"]>; readonly once: string },
) {
  const { sql, subscriptions } = yield* Books;
  const found =
    "for" in whose
      ? sql`record_collection = ${whose.for.collection} AND record_id = ${whose.for.id}
          AND once = ${whose.once}`
      : sql`account_id = ${whose.accountId}`;
  // Whoever stopped it pays no more parts, unless all were paid once and some of them are owed again.
  return yield* subscriptions.find(sql`${found} AND state = 'active' AND times_paid < times
    AND (renews = 1 OR times <= times_paid + (SELECT count(*) FROM payments p
      WHERE p.subscription_id = payments_subscriptions.id AND p.bill IS NOT NULL
        AND p.state IN ('open', 'processing')))`);
});

/**
 * The plan with which this is paid in parts already. Nobody pays for the same thing twice, neither whole
 * nor in parts, also if a card failed or the site has another price by now. What is for a record has a
 * name, and then it can be the plan of somebody else.
 */
export const boughtInParts = Effect.fnUntraced(function* (accountId: string | null, sale: Sold) {
  const { opens, for: record, once, every, times, creates } = sale;
  if (record) {
    if (once === null) return null;
    return (yield* plansInParts({ for: record, once })).at(0) ?? null;
  }
  // A membership can open the same as well.
  const isBought = every === null || times !== null;
  if (accountId === null || !opens || !isBought || creates.length) return null;
  const plans = yield* plansInParts({ accountId });
  return plans.find((one) => covers(one.opens, opens)) ?? null;
});

/** What an account goes on paying in parts, although it gets all of that with something bigger. */
export const partsWithin = Effect.fnUntraced(function* (
  accountId: string | null,
  opens: Opens | null,
) {
  if (accountId === null || !opens) return [];
  const plans = yield* plansInParts({ accountId });
  return plans.filter((one) => one.opens !== null && covers(opens, one.opens));
});

/** The payment that has paid for something with a name for a record, whole or as the last of its parts. */
export const paidByName = Effect.fnUntraced(function* ({ for: record, once }: Sold) {
  if (!record || once === null) return null;
  const { sql, payments, subscriptions } = yield* Books;
  const [plan] = yield* subscriptions.find(sql`record_collection = ${record.collection}
    AND record_id = ${record.id} AND once = ${once} AND state = 'active' AND times_paid >= times`);
  if (plan) return plan.lastPayment;
  const [whole] = yield* payments.find(sql`for_collection = ${record.collection}
    AND for_id = ${record.id} AND once = ${once} AND every IS NULL AND subscription_id IS NULL
    AND state = 'paid' AND (refunded < amount OR amount = 0)`);
  return whole?.id ?? null;
});

/** Whether somebody who stopped paying in parts has bought the same thing in another way since. */
export const isBoughtAgain = Effect.fnUntraced(function* (one: Subscription) {
  const { accountId, opens, once, every, times, recordCollection: collection, recordId: id } = one;
  if (times === null) return false;
  const record = once !== null && collection !== null && id !== null ? { collection, id } : null;
  const sale = { opens, for: record, once, every, times, creates: [] };
  if (yield* boughtInParts(accountId, sale)) return true;
  if ((yield* paidByName(sale)) !== null) return true;
  if (accountId === null || !opens) return false;
  return covers(opensOf(yield* (yield* Access).forGood(accountId)), opens);
});

/** What somebody can pay now for a plan: the next period, and parts that are owed again. */
export const openPaymentsOf = Effect.fnUntraced(function* ({ id, nextPayment }: Subscription) {
  const { sql, payments } = yield* Books;
  return yield* payments.find(sql`subscription_id = ${id} AND state = 'open'
    AND (id = ${nextPayment} OR bill IS NOT NULL)`);
});
