import { Access } from "@repo/access";
import * as Effect from "effect/Effect";

import { covers, opensOf } from "../rules/opens.ts";
import { isTheirs, type Sale } from "../rules/purchase.ts";
import { isSameRecord } from "../rules/taking-over.ts";
import { Books } from "./books.ts";
import { recordOf, type Subscription } from "./rows.ts";

/** What says whether two sales are of the same thing. */
type Sold = Pick<Sale, "opens" | "for" | "every" | "times"> & {
  readonly creates: readonly unknown[];
};

/**
 * Whether a plan in parts pays for what somebody buys now. A membership can open the same as well, and
 * a record can have other bills beside its parts.
 */
const isTheSame = (one: Subscription, { opens, for: record, every, times, creates }: Sold) => {
  if (record) return times !== null && isSameRecord(recordOf(one), record);
  const isBought = every === null || times !== null;
  return opens !== null && isBought && !creates.length && covers(one.opens, opens);
};

/**
 * The plan with which a buyer pays for this in parts already. Nobody pays for the same thing twice,
 * neither whole nor in parts, also if a card failed or the site has another price by now.
 */
export const boughtInParts = Effect.fnUntraced(function* (
  buyer: { readonly accountId: string | null; readonly guest: string | null },
  sale: Sold,
) {
  const { sql, subscriptions } = yield* Books;
  const { for: record } = sale;
  // Whatever opens something belongs to an account.
  const found = record
    ? sql`record_collection = ${record.collection} AND record_id = ${record.id}`
    : sql`account_id = ${buyer.accountId}`;
  // Whoever stopped it pays no more parts, unless all were paid once and some of them are owed again.
  const plans = yield* subscriptions.find(sql`${found} AND state = 'active' AND times_paid < times
    AND (renews = 1 OR times <= times_paid + (SELECT count(*) FROM payments p
      WHERE p.subscription_id = payments_subscriptions.id AND p.bill IS NOT NULL
        AND p.state IN ('open', 'processing')))`);
  return plans.find((one) => isTheirs(one, buyer) && isTheSame(one, sale)) ?? null;
});

/** Whether somebody who stopped paying in parts has bought the same thing in another way since. */
export const isBoughtAgain = Effect.fnUntraced(function* (one: Subscription) {
  const { accountId, opens, every, times } = one;
  if (times === null) return false;
  if (yield* boughtInParts(one, { opens, for: recordOf(one), every, times, creates: [] }))
    return true;
  if (accountId === null || !opens) return false;
  return covers(opensOf(yield* (yield* Access).forGood(accountId)), opens);
});

/** What somebody can pay now for a plan: the next period, and parts that are owed again. */
export const openPaymentsOf = Effect.fnUntraced(function* ({ id, nextPayment }: Subscription) {
  const { sql, payments } = yield* Books;
  return yield* payments.find(sql`subscription_id = ${id} AND state = 'open'
    AND (id = ${nextPayment} OR bill IS NOT NULL)`);
});
