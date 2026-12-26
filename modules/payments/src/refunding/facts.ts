import { type RecordName, records } from "@repo/data/contract";
import { ask, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { areAmong } from "../books/about-records.ts";
import { Books } from "../books/books.ts";
import { recordFor, recordOf, type Payment, type Subscription } from "../books/rows.ts";
import {
  recordsOf,
  type ArrivedPayment,
  type PaidSubscription,
  type ReturnFacts,
} from "../rules/returns.ts";

/** What a refund has to know, and the rows that it was read from. */
export interface ReadFacts extends ReturnFacts {
  readonly rows: {
    readonly payments: ReadonlyMap<string, Payment>;
    readonly subscriptions: ReadonlyMap<string, Subscription>;
  };
}

/**
 * Reads everything that is paid for a payment or a record, and for what goes with them. A payment
 * that was asked for by itself is there even if nothing of it is left.
 */
export const readFacts = Effect.fnUntraced(function* (
  target: { readonly payment: Payment } | { readonly record: RecordName },
) {
  const { sql, payments: allPayments, subscriptions, holdings: allHoldings } = yield* Books;

  const runningFor = Effect.fnUntraced(function* (found: readonly Subscription[]) {
    const ids = found.map(({ id }) => id);
    const olds = yield* subscriptions.find(
      sql`${isOneOf(sql, "replaced_by", ids)} AND state = 'active'`,
    );
    const inParts = found.filter(({ times }) => times !== null).map(({ id }) => id);
    const paidInParts = yield* allPayments.find(
      sql`${isOneOf(sql, "subscription_id", inParts)} AND state = 'paid'`,
    );
    return found.flatMap((one): PaidSubscription[] => {
      if (one.state !== "active" && one.state !== "waiting") return [];
      // Until the first charge, the payments of the plans that it waits for count as its own.
      const older = olds.filter(({ replacedBy }) => replacedBy === one.id);
      const last =
        one.lastPayment === null ? older.map((old) => old.lastPayment) : [one.lastPayment];
      // All parts of one price pay for the record, and not only the last one.
      const parts =
        "record" in target ? paidInParts.filter((part) => part.subscriptionId === one.id) : [];
      return [
        {
          id: one.id,
          record: recordOf(one),
          madeRecord: one.madeRecord,
          lastPayments: [
            ...new Set([...last.flatMap((id) => id ?? []), ...parts.map(({ id }) => id)]),
          ],
        },
      ];
    });
  });
  const subscriptionsAbout = Effect.fnUntraced(function* (goes: readonly RecordName[]) {
    const payment = "payment" in target ? target.payment : null;
    const found = yield* subscriptions.find(sql`state IN ('active', 'waiting') AND (
      last_payment = ${payment?.id ?? null}
      OR id = (SELECT replaced_by FROM payments_subscriptions
        WHERE last_payment = ${payment?.id ?? null} AND state = 'active')
      OR ${areAmong(sql, ["record_collection", "record_id"], goes)})`);
    // A plan that only runs out beside the one that took over pays for nothing here any more.
    return found.filter(
      (one) => one.replacedBy === null || !found.some(({ id }) => id === one.replacedBy),
    );
  });

  const first =
    "record" in target
      ? [target.record]
      : recordsOf(
          arrived(target.payment, [], yield* createdBy([target.payment.id])),
          yield* runningFor(yield* subscriptionsAbout([])),
        );
  const goes = first.length ? yield* ask(records, "going_with", { records: first }) : [];
  const about = yield* subscriptionsAbout(goes);
  const running = yield* runningFor(about);
  const lasts = running.flatMap(({ lastPayments }) => lastPayments);
  // The plus keeps SQLite from the index of subscriptions, which has most payments under NULL.
  const payments = yield* allPayments.find(sql`state = 'paid' AND (
    ${isOneOf(sql, "id", [...lasts, ...("payment" in target ? [target.payment.id] : [])])}
    OR (+subscription_id IS NULL AND ${areAmong(sql, ["for_collection", "for_id"], goes)})
    OR id IN (SELECT payment_id FROM payments_created
      WHERE ${areAmong(sql, ["collection", "record_id"], goes)}))`);
  const ids = payments.map(({ id }) => id);
  const holdings = yield* allHoldings.of(ids);
  const created = yield* createdBy(ids);
  return {
    goes,
    payments: payments.map((payment) => arrived(payment, holdings.get(payment.id) ?? [], created)),
    subscriptions: running,
    rows: {
      payments: new Map(payments.map((payment) => [payment.id, payment])),
      subscriptions: new Map(about.map((one) => [one.id, one])),
    },
  } satisfies ReadFacts;
});

type Created = ReadonlyMap<string, readonly RecordName[]>;

const readCreated = rowsOf(
  Schema.Struct({ payment: Schema.String, collection: Schema.String, id: Schema.String }),
);
const createdBy = Effect.fnUntraced(function* (payments: readonly string[]) {
  const { sql } = yield* Books;
  const rows = yield* readCreated(sql`
    SELECT payment_id AS payment, collection, record_id AS id FROM payments_created
    WHERE ${isOneOf(sql, "payment_id", payments)}`);
  const all = Map.groupBy(rows, ({ payment }) => payment);
  return new Map(
    [...all].map(([payment, found]) => [
      payment,
      found.map(({ collection, id }) => ({ collection, id })),
    ]),
  ) satisfies Created;
});

const arrived = (
  payment: Payment,
  holdings: ArrivedPayment["holdings"],
  created: Created,
): ArrivedPayment => ({
  id: payment.id,
  paidAt: payment.paidAt ?? payment.createdAt,
  currency: payment.currency,
  holdings: holdings.map(({ source, amount }) => ({ source, amount })),
  created: created.get(payment.id) ?? [],
  for: recordFor(payment),
  subscription: payment.subscriptionId,
});
