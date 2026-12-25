import { Records, refusalOf } from "@repo/data";
import { Call, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { again, Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import type { PaymentsInput } from "../contract/index.ts";
import { actAt } from "../jobs.ts";
import { endNow } from "../renewing/over.ts";
import { closeNextPayment, stopRenewing } from "../renewing/stop.ts";
import type { RecordName } from "../rules/taking-over.ts";
import { invalid, nameOf } from "../starting/sale.ts";
import { carryOut, planOrRefuse } from "./carry-out.ts";
import { readFacts } from "./facts.ts";

/** What the site or a member of staff asks for. */
export interface RefundRequest {
  readonly target: { readonly payment: string } | { readonly record: RecordName };
  readonly amount: { readonly minor: number; readonly currency: string } | null;
  readonly keep: boolean;
  readonly once: string | null;
  /** For the story of the payment. */
  readonly why: string;
}

export const refund = Effect.fn("payments.refund")(function* (
  input: PaymentsInput<"payments.refund">,
) {
  const { payment, record, amount, once } = input;
  if ((payment === null) === (record === null))
    return yield* invalid("Pass a payment ID or a record, and not both.");
  if (amount && amount.$money[0] < 0) return yield* invalid("An amount can't be below zero.");
  const keep = input.keep ?? (payment !== null && amount !== null);
  if (keep && amount && once === null)
    return yield* invalid(
      "A part that goes back needs a name, so that it goes back a single time.",
      'Pass once, as in once: "late:" + order.id.',
    );
  if (record && keep && !amount)
    return yield* invalid("Pass the amount that goes back.", "Use { amount, keep: true, once }.");
  yield* startRefund({
    target: record ? { record: nameOf(record) } : { payment: payment ?? "" },
    amount: amount && { minor: amount.$money[0], currency: amount.$money[1] },
    keep,
    once,
    why: "The site asked for it.",
  });
});

/** Saves a refund before any money moves. Asking again for the same changes nothing. */
export const startRefund = (request: RefundRequest) =>
  again(refundOnce(request)).pipe(
    Effect.catchTag("RuleBroken", (error) => {
      const refusal = refusalOf(error);
      return refusal ? Effect.fail(refusal) : Effect.die(error);
    }),
  );

const refundOnce = Effect.fnUntraced(function* (request: RefundRequest) {
  const { target, amount, keep, once, why } = request;
  const books = yield* Books;
  const records = yield* Records;
  const name =
    "record" in target ? `${target.record.collection} ${target.record.id}` : target.payment;
  if (once !== null) {
    const { sql } = books;
    const [before] = yield* books.refunds(sql`target = ${name} AND once = ${once}`);
    if (before && before.asked === (amount?.minor ?? null)) return;
    if (before)
      return yield* invalid(
        `"${once}" went back already, with another amount.`,
        "Choose another name in once if this is a second refund.",
      );
  }

  let subject: Parameters<typeof readFacts>[1];
  if ("record" in target) {
    const found = yield* records.find(target.record);
    if (!found)
      return yield* new Refusal({
        code: "not_found",
        message: `${target.record.collection} has no record with this ID.`,
        collection: target.record.collection,
      });
    // It was cancelled before, and money that went back once doesn't go back again.
    if (found.isDeleted) return;
    subject = target;
  } else {
    const payment = yield* books.payment(target.payment);
    const { extension } = yield* Call;
    if (!payment || payment.extension !== extension)
      return yield* new Refusal({
        code: "not_found",
        message: "There is no payment with this ID.",
      });
    if (payment.state !== "paid") return yield* stopPayment(books, payment, amount !== null);
    if (payment.refunded > 0 && payment.refunded === payment.amount && amount === null) return;
    subject = { payment };
  }

  const facts = yield* readFacts(books, subject);
  const plan = yield* planOrRefuse(
    {
      target,
      amount: amount?.minor ?? null,
      currency: amount?.currency ?? null,
      keep,
      anyway: false,
    },
    facts,
  );
  const statements = yield* carryOut(books, facts, plan, {
    request: crypto.randomUUID(),
    why,
    target: name,
    once,
    asked: amount?.minor ?? null,
  });
  if (statements.length) yield* books.batch(statements);
});

/** Nothing arrived yet, so nothing can go back. What still arrives goes back by itself. */
const stopPayment = Effect.fnUntraced(function* (books: Books, payment: Payment, isPart: boolean) {
  if (payment.state === "closed") return;
  if (isPart) return yield* invalid("The money for this payment hasn't arrived yet.");
  const records = yield* Records;
  const one =
    payment.subscriptionId === null ? null : yield* books.subscription(payment.subscriptionId);
  if (one?.state === "waiting")
    return yield* Effect.asVoid(books.batch(yield* endNow(books, one, "refunded")));
  if (one?.state === "active")
    return yield* Effect.asVoid(
      books.batch([...(yield* stopRenewing(books, one)), ...(yield* closeNextPayment(books, one))]),
    );
  const attempts = yield* books.attempts(
    books.sql`payment_id = ${payment.id} AND look_at IS NOT NULL`,
  );
  yield* books.batch([
    books.unchanged("payments", payment),
    books.update("payments", payment.id, {
      state: "closed",
      closedBecause: "cancelled",
      heldUntil: null,
    }),
    ...(yield* records.release(payment.creates)),
    ...(yield* Effect.forEach(attempts, ({ id }) => actAt("attempt", id))),
    books.note({ payment: payment.id }, "It was cancelled before it was paid."),
  ]);
});
