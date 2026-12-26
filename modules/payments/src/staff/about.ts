import { Accounts } from "@repo/accounts";
import { wireMoney } from "@repo/definition/wire";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import { Books } from "../books/books.ts";
import type { StaffInput } from "../contract/staff.ts";
import { isBill, isTestPayment, membershipLine, paymentLines } from "./lines.ts";

/** Enough for one place in a page. The list of payments has the rest. */
const most = 10;

/**
 * What belongs to a person: what their account bought, and what somebody paid with their address
 * before they had one. A payment of another account stays that one's, also after it was deleted
 * and somebody new joined with the same address.
 */
const ofPerson = Effect.fnUntraced(function* (accountId: string) {
  const { sql } = yield* Books;
  const account = (yield* (yield* Accounts).describe([accountId])).get(accountId);
  const email = Predicate.isString(account?.["email"]) ? account["email"].toLowerCase() : null;
  const theirs = sql`(account_id = ${accountId}
    OR (account_id IS NULL AND lower(buyer_email) = ${email}))`;
  return { payments: theirs, memberships: theirs };
});

const ofRecord = Effect.fnUntraced(function* (record: { collection: string; id: string }) {
  const { sql } = yield* Books;
  const { collection, id } = record;
  return {
    payments: sql`((for_collection = ${collection} AND for_id = ${id})
      OR id IN (SELECT payment_id FROM payments_created
        WHERE collection = ${collection} AND record_id = ${id}))`,
    memberships: sql`record_collection = ${collection} AND record_id = ${id}`,
  };
});

export const moneyAbout = Effect.fnUntraced(function* ({ about }: StaffInput<"money.about">) {
  const { sql, payments, subscriptions } = yield* Books;
  const found = yield* "record" in about ? ofRecord(about.record) : ofPerson(about.accountId);
  const paid = yield* sql<{ currency: string; minorUnits: number }>`
    SELECT currency, sum(amount - refunded) AS minorUnits FROM payments
    WHERE ${found.payments} AND state = 'paid' AND NOT ${yield* isTestPayment}
    GROUP BY currency HAVING minorUnits > 0 ORDER BY minorUnits DESC`;
  const open = yield* payments.find(sql`${found.payments} AND ${yield* isBill}`);
  const running = yield* subscriptions.find(
    sql`${found.memberships} AND state IN ('active', 'waiting')`,
  );
  const { items, nextCursor } = yield* payments.page(
    sql`${found.payments} AND state IN ('processing', 'paid')`,
    most,
  );
  return {
    paid: paid.map(({ currency, minorUnits }) => wireMoney(minorUnits, currency)),
    open: yield* paymentLines(open),
    memberships: running.map(membershipLine),
    payments: yield* paymentLines(items),
    hasMore: nextCursor !== null,
  };
});
