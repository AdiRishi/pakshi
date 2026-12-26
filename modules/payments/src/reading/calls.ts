import { wireDate, wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Call, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import type { payments } from "../contract/index.ts";
import { cancelRenewal } from "../renewing/cancel.ts";
import { isTheirs } from "../rules/purchase.ts";
import { payUrl } from "../starting/addresses.ts";
import { currentPerson } from "../starting/people.ts";
import { nameOf } from "../starting/sale.ts";
import { presentPayment, presentPayments, presentSubscription } from "./present.ts";

/** Whether a payment or a subscription belongs to whoever asks. A handler may see all of them. */
const mayAsk = Effect.gen(function* () {
  const { visitor, extension } = yield* Call;
  const accountId = (yield* currentPerson)?.id ?? null;
  return (row: Pick<Payment, "accountId" | "guest" | "extension">) =>
    row.extension === extension &&
    (visitor === null || isTheirs(row, { accountId, guest: visitor.guest }));
});

export const getPayment = Effect.fnUntraced(function* ({ id }: InputOf<typeof payments, "get">) {
  const payment = yield* (yield* Books).payments.one(id);
  if (!payment || !(yield* mayAsk)(payment)) return null;
  return yield* presentPayment(payment);
});

/** The money for a record that arrived or is on its way, the oldest first. */
export const listPayments = Effect.fnUntraced(function* ({
  record,
}: InputOf<typeof payments, "list">) {
  const { sql, payments: all } = yield* Books;
  const { collection, id } = nameOf(record);
  const mine = yield* mayAsk;
  const { visitor } = yield* Call;
  const payments = yield* all.find(sql`state IN ('processing', 'paid')
    AND ((for_collection = ${collection} AND for_id = ${id})
      OR id IN (SELECT payment_id FROM payments_created
        WHERE collection = ${collection} AND record_id = ${id}))`);
  const presented = yield* presentPayments(payments);
  return presented.map((shown, index) => {
    const payment = payments[index];
    if (visitor === null || (payment && mine(payment))) return shown;
    const { id: name, title, amount, status, refunded, paidAt } = shown;
    return { id: name, title, amount, status, refunded, paidAt, buyer: null };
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
  const theirs = own === null ? sql`guest = ${visitor?.guest ?? null}` : sql`account_id = ${own}`;
  const [time = "", last = ""] = cursor?.split(" ") ?? [];
  const found = yield* payments.find(
    sql`id IN (SELECT id FROM payments WHERE ${sql.and([
      sql`state = 'paid' AND extension IS ${extension}`,
      ...(from ? [sql`paid_at >= ${Date.parse(from.$date)}`] : []),
      ...(until ? [sql`paid_at < ${Date.parse(until.$date)}`] : []),
      ...(accountId === null ? [] : [sql`account_id = ${accountId}`]),
      ...(visitor ? [theirs] : []),
      ...(cursor === null ? [] : [sql`(paid_at, id) > (${Number(time)}, ${last})`]),
    ])} ORDER BY paid_at, id LIMIT ${pageSize + 1})`,
  );
  const sorted = found.toSorted(
    (one, other) => (one.paidAt ?? 0) - (other.paidAt ?? 0) || (one.id < other.id ? -1 : 1),
  );
  const page = sorted.slice(0, pageSize);
  const end = sorted.length > pageSize ? page.at(-1) : undefined;
  const back = Map.groupBy(
    // Money for a second payment of the same thing went back too, and was never part of this one.
    yield* refunds.find(sql`counts_at IS NOT NULL AND cause ->> 'decided' IS NOT 'won'
      AND attempt_id IN (SELECT paid_by FROM payments
      WHERE id IN (SELECT value FROM json_each(${JSON.stringify(page.map(({ id }) => id))})))`),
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
    nextCursor: end ? `${end.paidAt} ${end.id}` : null,
  };
});

export const listBills = Effect.fnUntraced(function* ({
  record,
}: InputOf<typeof payments, "bills">) {
  const { sql, payments: all } = yield* Books;
  const { collection, id } = nameOf(record);
  const payments = yield* all.find(sql`state = 'open' AND every IS NULL
    AND (once IS NOT NULL OR bill IS NOT NULL)
    AND for_collection = ${collection} AND for_id = ${id}`);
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
