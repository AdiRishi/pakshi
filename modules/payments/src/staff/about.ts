import { Accounts, visibleRecords } from "@repo/accounts";
import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Call, checkPerson, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import { moneyOf } from "../books/money-of.ts";
import type { money } from "../contract/staff.ts";
import { isBill, isTestPayment, membershipLines, paymentLines } from "./lines.ts";

/** Enough for one place in a page. The list of payments has the rest. */
const most = 10;

/**
 * What belongs to a person: what their account bought, and what somebody paid with their address
 * before they had one. A payment of somebody else stays theirs, also after they were deleted and
 * somebody new came with the same address.
 */
const ofPerson = Effect.fnUntraced(function* (accountId: string, withoutOrders = false) {
  yield* checkPerson("people.read");
  const { sql } = yield* Books;
  const inApp = (yield* Call).release.definition.accounts?.join === "app";
  const person = (yield* (yield* Accounts).describe([accountId])).get(accountId);
  const address = inApp && person?.["userId"] ? null : (person?.email ?? null);
  const theirs = sql`(account_id = ${accountId}
    OR (account_id IS NULL AND lower(buyer_email) = ${address}))`;
  return {
    payments: withoutOrders ? sql`${theirs} AND goods IS NULL` : theirs,
    memberships: theirs,
  };
});

const ofRecord = Effect.fnUntraced(function* (record: { collection: string; id: string }) {
  const { sql } = yield* Books;
  if (!(yield* visibleRecords([record]))(record)) return { payments: sql`0`, memberships: sql`0` };
  const { collection, id } = record;
  return {
    payments: moneyOf(sql, record),
    memberships: sql`record_collection = ${collection} AND record_id = ${id}`,
  };
});

const readPaid = rowsOf(Schema.Struct({ currency: Schema.String, minorUnits: Schema.Int }));

export const moneyAbout = Effect.fnUntraced(function* ({ about }: InputOf<typeof money, "about">) {
  const { sql, payments, subscriptions } = yield* Books;
  const found = yield* "record" in about
    ? ofRecord(about.record)
    : ofPerson(about.accountId, about.withoutOrders);
  const paid = yield* readPaid(sql`
    SELECT currency, sum(amount - refunded + coalesce((
        SELECT sum(r.amount) FROM payments_refunds r
        WHERE r.attempt_id = payments.paid_by AND r.state <> 'done'
      ), 0)) AS minorUnits FROM payments
    WHERE ${found.payments} AND state = 'paid' AND mistaken = 0 AND NOT ${yield* isTestPayment}
    GROUP BY currency HAVING minorUnits > 0 ORDER BY minorUnits DESC`);
  const open = yield* payments.find(sql`${found.payments} AND ${yield* isBill}`);
  const running = yield* subscriptions.find(
    sql`${found.memberships} AND state IN ('active', 'waiting')`,
  );
  const latest = yield* payments.latest(
    sql`${found.payments} AND state IN ('processing', 'paid')`,
    most + 1,
  );
  return {
    paid: paid.map(({ currency, minorUnits }) => wireMoney(minorUnits, currency)),
    open: yield* paymentLines(open),
    memberships: yield* membershipLines(running),
    payments: yield* paymentLines(latest.slice(0, most)),
    hasMore: latest.length > most,
  };
});
