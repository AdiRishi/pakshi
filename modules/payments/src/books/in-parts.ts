import * as Effect from "effect/Effect";

import { covers } from "../rules/opens.ts";
import type { Sale } from "../rules/purchase.ts";
import { isPaidUp } from "../rules/renewals.ts";
import { Books } from "./books.ts";

/**
 * The plan with which an account pays for this in parts already, and which charges the next one. Nobody
 * pays for the same thing twice, neither whole nor in other parts. A membership can open it as well.
 */
export const boughtInParts = Effect.fnUntraced(function* (
  accountId: string | null,
  sale: Pick<Sale, "opens" | "for" | "every" | "times"> & { readonly creates: readonly unknown[] },
) {
  const { opens, every, times } = sale;
  const isBought = every === null || times !== null;
  if (accountId === null || !opens || !isBought || sale.creates.length || sale.for) return null;
  const { sql, subscriptions } = yield* Books;
  const plans = yield* subscriptions.find(sql`account_id = ${accountId} AND state = 'active'
    AND renews = 1 AND times IS NOT NULL`);
  return plans.find((one) => !isPaidUp(one) && covers(one.opens, opens)) ?? null;
});
