import { wireMoney } from "@repo/definition";
import { Call, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import type { PaymentsInput } from "../contract/index.ts";
import { cancelRenewal } from "../renewing/cancel.ts";
import { payUrl } from "../starting/addresses.ts";
import { currentPerson } from "../starting/people.ts";
import { nameOf } from "../starting/sale.ts";
import { presentPayment, presentSubscription } from "./present.ts";

/** Whether a payment or a subscription belongs to whoever asks. A handler may see all of them. */
const isTheirs = Effect.gen(function* () {
  const { visitor, extension } = yield* Call;
  const accountId = (yield* currentPerson)?.id ?? null;
  return (row: Pick<Payment, "accountId" | "guest" | "extension">) =>
    row.extension === extension &&
    (visitor === null ||
      (row.accountId !== null && row.accountId === accountId) ||
      (row.guest !== null && row.guest === visitor.guest));
});

export const getPayment = Effect.fnUntraced(function* ({ id }: PaymentsInput<"payments.get">) {
  const payment = yield* (yield* Books).payments.one(id);
  if (!payment || !(yield* isTheirs)(payment)) return null;
  return yield* presentPayment(payment);
});

/** The money for a record that arrived or is on its way, the oldest first. */
export const listPayments = Effect.fnUntraced(function* ({
  record,
}: PaymentsInput<"payments.list">) {
  const { sql, payments: all } = yield* Books;
  const { collection, id } = nameOf(record);
  const mine = yield* isTheirs;
  const { visitor } = yield* Call;
  const payments = yield* all.find(sql`state IN ('processing', 'paid')
    AND ((for_collection = ${collection} AND for_id = ${id})
      OR id IN (SELECT payment_id FROM payments_created
        WHERE collection = ${collection} AND record_id = ${id}))`);
  return yield* Effect.forEach(payments, (payment) =>
    Effect.map(presentPayment(payment), (shown) => {
      if (visitor === null || mine(payment)) return shown;
      const { id: name, title, amount, status, refunded, paidAt } = shown;
      return { id: name, title, amount, status, refunded, paidAt, buyer: null };
    }),
  );
});

export const listBills = Effect.fnUntraced(function* ({ record }: PaymentsInput<"payments.bills">) {
  const { sql, payments: all } = yield* Books;
  const { collection, id } = nameOf(record);
  const payments = yield* all.find(sql`state = 'open' AND once IS NOT NULL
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
}: PaymentsInput<"payments.subscriptions">) {
  const { sql, subscriptions } = yield* Books;
  const { visitor, extension } = yield* Call;
  const person = accountId === null ? yield* currentPerson : null;
  const account = visitor === null ? accountId : (person?.id ?? null);
  const all = yield* subscriptions.find(sql`state IN ('active', 'waiting') AND replaced_by IS NULL
    AND (account_id = ${account} OR guest = ${visitor?.guest ?? null})`);
  const own = all.filter((one) => one.extension === extension);
  return yield* Effect.forEach(own, presentSubscription);
});

export const cancel = Effect.fnUntraced(function* ({ id }: PaymentsInput<"payments.cancel">) {
  const { subscriptions } = yield* Books;
  const one = yield* subscriptions.one(id);
  const isOver = one?.state === "ended" || one?.state === "replaced" || one?.replacedBy != null;
  if (!one || isOver || !(yield* isTheirs)(one))
    return yield* new Refusal({
      code: "not_found",
      message: "There is no subscription with this ID.",
    });
  yield* cancelRenewal(id, { _tag: "stopped", by: "site" });
  const latest = yield* subscriptions.one(id);
  return yield* presentSubscription(latest ?? one);
});
