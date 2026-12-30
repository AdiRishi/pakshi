import type { Subject } from "@repo/accounts/contract";
import { invoices } from "@repo/invoices/contract";
import { ask, readCopyRows } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { SqlClient } from "effect/sql/SqlClient";
import * as Struct from "effect/Struct";

import { Books } from "./books.ts";
import type { Payment } from "./rows.ts";

const addressesOf = (sql: SqlClient, { addresses }: Subject) =>
  sql`SELECT lower(value) FROM json_each(${JSON.stringify(addresses)})`;

export const guestOf = (sql: SqlClient, who: Subject) =>
  sql`account_id IS NULL AND lower(buyer_email) IN (${addressesOf(sql, who)})`;

/** A payer can be settling somebody else's bill. Never follow it to the other person's details. */
const paidBy = (sql: SqlClient, who: Subject) =>
  sql`payer ->> 'accountId' = ${who.account} OR (payer ->> 'accountId' IS NULL
    AND lower(payer ->> 'email') IN (${addressesOf(sql, who)}))`;

export const copyBooks = Effect.fnUntraced(function* (who: Subject) {
  const { sql, payments, subscriptions } = yield* Books;
  const mine = sql`account_id = ${who.account} OR (${guestOf(sql, who)})`;
  const paid = yield* payments.find(mine);
  const plans = yield* subscriptions.find(mine);
  const refunds =
    yield* readCopyRows(sql`SELECT payment_id, amount, currency, state, created_at, done_at
    FROM payments_refunds WHERE payment_id IN (SELECT id FROM payments WHERE ${mine})`);
  const attempts =
    yield* readCopyRows(sql`SELECT provider, kind, amount, currency, state, created_at, paid_at,
    payer ->> 'email' AS email FROM payments_attempts WHERE ${paidBy(sql, who)}`);
  const mineToRead = paid.filter(
    ({ buyerEmail }) => buyerEmail === null || who.addresses.includes(buyerEmail.toLowerCase()),
  );
  const documents = mineToRead.length
    ? yield* ask(invoices, "copies", { source: "payments", ids: mineToRead.map(({ id }) => id) })
    : [];
  const contact = (one: Pick<Payment, "buyerEmail" | "buyerName" | "buyerPlace" | "billing">) =>
    one.buyerEmail && !who.addresses.includes(one.buyerEmail.toLowerCase())
      ? {}
      : Struct.pick(one, ["buyerEmail", "buyerName", "buyerPlace", "billing"]);
  return {
    data: {
      payments: paid.map((payment) => ({
        ...Struct.pick(payment, [
          "id",
          "title",
          "amount",
          "currency",
          "refunded",
          "state",
          "createdAt",
          "paidAt",
          "subscriptionId",
          "metadata",
        ]),
        ...contact(payment),
        order: payment.goods,
      })),
      subscriptions: plans.map((plan) => ({
        ...Struct.pick(plan, [
          "id",
          "title",
          "price",
          "currency",
          "every",
          "startsAt",
          "paidUntil",
          "state",
          "endedAt",
          "metadata",
        ]),
        ...contact(plan),
      })),
      attempts,
      refunds,
      invoices: documents,
    },
  };
});

/** Keep the amounts and provider references needed for refunds. A purchase key can include form values. */
export const forgetBuyer = Effect.fnUntraced(function* (who: Subject) {
  const { sql, payments, subscriptions } = yield* Books;
  const mine = sql`account_id = ${who.account}`;
  const theirs = sql`payment_id IN (SELECT id FROM payments WHERE ${mine})
    OR subscription_id IN (SELECT id FROM payments_subscriptions WHERE ${mine})`;
  const payer = paidBy(sql, who);
  const addresses = addressesOf(sql, who);
  yield* sql`UPDATE payments_terms SET account_id = NULL, buyer_email = NULL
    WHERE payment_id IN (SELECT id FROM payments WHERE ${mine})
      OR account_id = ${who.account} OR lower(buyer_email) IN (${addresses})`;
  yield* sql`UPDATE payments_attempts SET
    asked = CASE WHEN state = 'paid' OR asked = 'null' THEN 'null'
      ELSE json_set(asked, '$.buyer.name', NULL, '$.buyer.email', NULL) END,
    payer = CASE WHEN ${payer} THEN NULL
      WHEN ${theirs} THEN json_set(payer, '$.name', NULL, '$.place', NULL, '$.billing', NULL)
      ELSE payer END
    WHERE ${theirs} OR ${payer} OR lower(asked ->> '$.buyer.email') IN (${addresses})`;
  yield* sql`UPDATE payments_news SET details = json_remove(details, '$.to')
    WHERE lower(details ->> 'to') IN (${addresses})`;
  yield* sql`UPDATE payments_attention SET alert = json_set(alert, '$.email', NULL)
    WHERE lower(alert ->> 'email') IN (${addresses})`;
  const cleared = {
    buyerName: null,
    buyerEmail: null,
    buyerPlace: null,
    billing: null,
    accountId: null,
    guest: null,
    metadata: {},
    returnTo: "/",
  };
  yield* subscriptions.renewLinks(mine);
  yield* subscriptions.updateAll(mine, cleared);
  yield* payments.updateAll(sql`${mine} AND goods IS NULL AND for_id IS NULL AND bill IS NULL`, {
    purchase: null,
  });
  yield* payments.updateAll(mine, { ...cleared, cameFrom: "/" });
});
