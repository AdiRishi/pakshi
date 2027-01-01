import { visibleRecords } from "@repo/accounts";
import { epochMillis } from "@repo/definition/time";
import { wireDate, wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { afterPosition, Call, isOneOf, Refusal, takePage } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { mayBePaid } from "../books/may-be-paid.ts";
import { moneyOf } from "../books/money-of.ts";
import type { payments } from "../contract/index.ts";
import { cancelRenewal } from "../renewing/cancel.ts";
import { isTheirs } from "../rules/purchase.ts";
import { payUrl } from "../starting/addresses.ts";
import { currentPerson } from "../starting/people.ts";
import { nameOf } from "../starting/sale.ts";
import {
  asPaidByAnother,
  presentPayment,
  presentPayments,
  presentSubscription,
} from "./present.ts";
import { hasPaid, mayAsk, owns } from "./theirs.ts";

export const getPayment = Effect.fnUntraced(function* ({ id }: InputOf<typeof payments, "get">) {
  const payment = yield* (yield* Books).payments.one(id);
  if (!payment) return null;
  if ((yield* mayAsk)(payment)) return yield* presentPayment(payment);
  return (yield* hasPaid(payment)) ? asPaidByAnother(yield* presentPayment(payment)) : null;
});

/**
 * The money for a record that arrived or is on its way, the oldest first. For a record of their own, a
 * visitor also sees that somebody else paid, and not who. For any other, only what they paid.
 */
export const listPayments = Effect.fnUntraced(function* ({
  record,
}: InputOf<typeof payments, "list">) {
  const { sql, payments: all } = yield* Books;
  const mine = yield* mayAsk;
  const { visitor } = yield* Call;
  const name = nameOf(record);
  if (!(yield* visibleRecords([name]))(name)) return [];
  const found = yield* all.find(sql`state IN ('processing', 'paid') AND ${moneyOf(sql, name)}`);
  const payments = (yield* owns(name)) ? found : found.filter(mine);
  const presented = yield* presentPayments(payments);
  return presented.map((shown, index) => {
    const payment = payments[index];
    return visitor === null || (payment && mine(payment)) ? shown : asPaidByAnother(shown);
  });
});

const pageSize = 100;

/** One page of the payments that arrived in a time. A visitor gets only what they paid. */
export const listArrived = Effect.fnUntraced(function* ({
  from,
  until,
  accountId,
  cursor,
}: InputOf<typeof payments, "all">) {
  const { sql, payments, refunds } = yield* Books;
  const { visitor, extension } = yield* Call;
  const own = (yield* currentPerson)?.id ?? null;
  const theirs =
    own === null
      ? sql`account_id IS NULL AND guest = ${visitor?.guest ?? null}`
      : sql`account_id = ${own}`;
  const found = yield* payments.find(
    sql`${sql.and([
      sql`state = 'paid' AND extension IS ${extension}`,
      ...(from ? [sql`paid_at >= ${epochMillis(from.$date)}`] : []),
      ...(until ? [sql`paid_at < ${epochMillis(until.$date)}`] : []),
      ...(accountId === null ? [] : [sql`account_id = ${accountId}`]),
      ...(visitor ? [theirs] : []),
      afterPosition(sql, cursor, sql`(paid_at, id)`, "asc"),
    ])}`,
    sql`paid_at, id LIMIT ${pageSize + 1}`,
  );
  const { items: page, nextCursor } = takePage(found, ({ paidAt, id }) => [paidAt, id], pageSize);
  const ids = page.map(({ id }) => id);
  const back = Map.groupBy(
    // Money for a second payment of the same thing went back too, and was never part of this one.
    yield* refunds.find(sql`counts_at IS NOT NULL AND cause ->> 'decided' IS NOT 'won'
      AND attempt_id IN (SELECT paid_by FROM payments
      WHERE ${isOneOf(sql, "id", ids)})`),
    ({ source }) => source,
  );
  const shown = yield* presentPayments(page);
  return {
    items: shown.map((payment) => ({
      ...payment,
      refunds: (back.get(payment.id) ?? []).map(({ amount, currency, countsAt, createdAt }) => ({
        amount: wireMoney(amount, currency),
        at: wireDate(new Date(countsAt ?? createdAt)),
      })),
    })),
    nextCursor,
  };
});

export const listBills = Effect.fnUntraced(function* ({
  record,
}: InputOf<typeof payments, "bills">) {
  const { sql, payments: all } = yield* Books;
  const link = nameOf(record);
  if (!(yield* visibleRecords([link]))(link)) return [];
  const { collection, id } = link;
  const found = yield* all.find(sql`state = 'open' AND every IS NULL
    AND (once IS NOT NULL OR bill IS NOT NULL)
    AND for_collection = ${collection} AND for_id = ${id}`);
  const mine = yield* mayAsk;
  // Nobody is asked again for what they may have paid already.
  const perhapsPaid = yield* mayBePaid(found.map((payment) => payment.id));
  const unpaid = found.filter((payment) => !perhapsPaid.has(payment.id));
  const payments = (yield* owns({ collection, id })) ? unpaid : unpaid.filter(mine);
  return yield* Effect.forEach(payments, (payment) =>
    Effect.map(payUrl(payment), (url) => ({
      title: payment.title,
      amount: wireMoney(payment.price, payment.currency),
      url,
    })),
  );
});

/** Those that aren't over. One that another has taken over is left out. */
export const listSubscriptions = Effect.fnUntraced(function* ({
  accountId,
}: InputOf<typeof payments, "subscriptions">) {
  const { sql, subscriptions } = yield* Books;
  const { visitor, extension } = yield* Call;
  const who = {
    accountId: visitor === null ? accountId : ((yield* currentPerson)?.id ?? null),
    guest: visitor?.guest ?? null,
  };
  const all = yield* subscriptions.find(sql`state IN ('active', 'waiting') AND replaced_by IS NULL
    AND (account_id = ${who.accountId} OR guest = ${who.guest})`);
  const own = all.filter((one) => one.extension === extension && isTheirs(one, who));
  return yield* Effect.forEach(own, presentSubscription);
});

export const cancel = Effect.fnUntraced(function* ({ id }: InputOf<typeof payments, "cancel">) {
  const { subscriptions } = yield* Books;
  const one = yield* subscriptions.one(id);
  const isOver = one?.state === "ended" || one?.state === "replaced" || one?.replacedBy != null;
  if (!one || isOver || !(yield* mayAsk)(one))
    return yield* new Refusal({
      code: "not_found",
      message: "There is no subscription with this ID.",
    });
  yield* cancelRenewal(id, { _tag: "stopped", by: "site" });
  const latest = yield* subscriptions.one(id);
  return yield* presentSubscription(latest ?? one);
});
