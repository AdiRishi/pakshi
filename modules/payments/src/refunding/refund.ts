import { records } from "@repo/data/contract";
import type { WireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { ask, Call, hash, Refusal, staffRefusal, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { Books } from "../books/books.ts";
import { keptOnce } from "../books/names.ts";
import { requireSinglePayment } from "../books/order.ts";
import type { Cause, Payment } from "../books/rows.ts";
import { runTheirs } from "../books/theirs.ts";
import type { payments } from "../contract/index.ts";
import { doAt, settleJob } from "../jobs.ts";
import { mayCancel, mayGiveBack } from "../reading/theirs.ts";
import { endNow } from "../renewing/over.ts";
import { closeNextPayment, stopRenewing } from "../renewing/stop.ts";
import { totalOf } from "../rules/money.ts";
import type { ReturnFacts } from "../rules/returns.ts";
import type { RecordName } from "../rules/taking-over.ts";
import { freePlaces } from "../settling/places.ts";
import { settle } from "../settling/settle.ts";
import { closePages } from "../starting/hold.ts";
import { invalid, nameOf } from "../starting/sale.ts";
import { forStaff } from "../texts/staff/index.ts";
import { askFirst, wentBackBefore } from "./ask-first.ts";
import { carryOut, planOrRefuse } from "./carry-out.ts";
import { takenIsDecided } from "./decide.ts";
import { readFacts } from "./facts.ts";

/** What the site or a member of staff asks for. */
export interface RefundRequest {
  readonly target: { readonly payment: string } | { readonly record: RecordName };
  readonly amount: { readonly minorUnits: number; readonly currency: string } | null;
  readonly keep: boolean;
  readonly once: string | null;
  readonly cause: Cause;
  /** What `stateOf` said when staff looked. Something else since then stops the refund. */
  readonly seen?: string;
  /** What was left of the payment then. Less of it now stops the refund too, and says how much went. */
  readonly left?: WireMoney;
  /** What the shop saves with it, such as the things that came back. */
  readonly also?: readonly Statement<object>[];
}

/** Names everything that a refund is worked out from, so that staff agree to what they saw. */
export const stateOf = ({ goes, payments, subscriptions }: ReturnFacts) =>
  hash(JSON.stringify([goes, payments, subscriptions]));

/** What can still go back of one payment. */
export const leftOf = ({ payments }: ReturnFacts, id: string) =>
  totalOf(payments.find((one) => one.id === id)?.holdings ?? []);

/** Refuses whoever looks at a payment as it was before some of its money went back. */
export const checkLeft = Effect.fnUntraced(function* (
  now: number,
  left: WireMoney | undefined,
  currency: string,
) {
  const [before, theirs] = left?.$money ?? [now, currency];
  if (before === now && theirs === currency) return;
  return yield* staffRefusal(
    "condition",
    before > now && theirs === currency
      ? forStaff.said("refund.wentBack", { amount: { minorUnits: before - now, currency } })
      : forStaff.said("refund.changed"),
  );
});

export const refund = Effect.fn("payments.refund")(function* (
  input: InputOf<typeof payments, "refund">,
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
  const { actor, staff } = yield* Call;
  if (record && !(yield* mayCancel(nameOf(record)))) return yield* noRecord(nameOf(record));
  if (payment !== null) {
    const found = yield* (yield* Books).payments.one(payment);
    if (!found || !(yield* mayGiveBack(found))) return yield* noPayment;
  }
  yield* startRefund({
    target: record ? { record: nameOf(record) } : { payment: payment ?? "" },
    amount: amount && { minorUnits: amount.$money[0], currency: amount.$money[1] },
    keep,
    once,
    cause: actor === "staff" && staff ? { _tag: "staff", name: staff.name } : { _tag: "site" },
  });
});

/**
 * Saves a refund before any money moves. Asking again for the same changes nothing. The bank says first
 * what went back already, and then everything is worked out from the books as they are.
 */
export const startRefund = Effect.fnUntraced(function* (request: RefundRequest) {
  const subject = yield* subjectOf(request);
  if (!subject) return;
  if (isArrived(subject)) yield* askFirst(yield* readFacts(subject));
  yield* transaction(
    Effect.gen(function* () {
      if (!request.keep && "payment" in subject) yield* requireSinglePayment(subject.payment);
      yield* refundOnce(request);
    }),
  );
});

/**
 * Asks the providers whether somebody has paid, before a payment is closed because its time is over.
 * Money that they know of is counted, also from a page that is over here and that its provider couldn't
 * close. `false` while one of them doesn't answer.
 */
export const isSettled = Effect.fnUntraced(function* (id: string) {
  const { sql, payments, attempts } = yield* Books;
  const payment = yield* payments.one(id);
  if (payment?.state !== "open") return true;
  if ((yield* closePages(payment)) === "unknown") return false;
  const late = yield* attempts.find(sql`payment_id = ${id} AND state = 'late'`);
  const outcomes = yield* Effect.forEach(late, (attempt) => settle(attempt.id));
  return !outcomes.includes("unknown");
});

/** Closes a payment that nobody made. If somebody pays it at this moment, it stays as it is. */
export const closeUnpaid = Effect.fnUntraced(function* (id: string) {
  const payment = yield* (yield* Books).payments.one(id);
  if (payment?.state === "open") yield* stopPayment(payment);
}, transaction);

const noPayment = new Refusal({
  code: "not_found",
  message: "There is no payment with this ID.",
});
/** A visitor reads the same about the record of somebody else. */
const noRecord = ({ collection }: RecordName) =>
  new Refusal({
    code: "not_found",
    message: `${collection} has no record with this ID.`,
    collection,
  });

const nameOfTarget = ({ target }: RefundRequest) =>
  "record" in target ? `${target.record.collection} ${target.record.id}` : target.payment;

type Subject = { readonly payment: Payment } | { readonly record: RecordName };
const isArrived = (subject: Subject) => "record" in subject || subject.payment.state === "paid";

/** What a refund is about. `null` if there is nothing to do any more. */
const subjectOf = Effect.fnUntraced(function* (request: RefundRequest) {
  const { target, amount, once } = request;
  const { sql, payments, refunds } = yield* Books;
  if (once !== null) {
    const [before] = yield* refunds.find(
      sql`target = ${nameOfTarget(request)} AND once = ${yield* keptOnce(once)}`,
    );
    if (before && before.asked === (amount?.minorUnits ?? null)) return null;
    if (before)
      return yield* new Refusal({
        code: "invalid",
        message: `"${once}" went back already, with another amount.`,
        fix: "Choose another name in once if this is a second refund.",
        says: forStaff.said("refund.doneBefore"),
      });
  }

  if ("record" in target) {
    const found = yield* ask(records, "find", target.record);
    if (!found) return yield* noRecord(target.record);
    // It was cancelled before, and money that went back once doesn't go back again.
    return found.isDeleted ? null : (target satisfies Subject);
  }
  const payment = yield* payments.one(target.payment);
  const { extension } = yield* Call;
  if (!payment || payment.extension !== extension) return yield* noPayment;
  const wantsNothing =
    amount === null ? payment.refunded === payment.amount : amount.minorUnits === 0;
  // What was bought can still be the buyer's after all of the money went back.
  const isDone = payment.state === "paid" && wantsNothing && payment.cancelledAt !== null;
  return isDone ? null : ({ payment } satisfies Subject);
});

/** A refund inside the transaction of whoever asks, who has asked the bank first if it has to. */
export const refundOnce = Effect.fnUntraced(function* (request: RefundRequest) {
  const { target, amount, keep, once, cause, seen, left, also = [] } = request;
  const subject = yield* subjectOf(request);
  if (!subject) return;
  if ("payment" in subject && !isArrived(subject)) {
    if (subject.payment.state === "closed") return;
    if (amount !== null) return yield* invalid("The money for this payment hasn't arrived yet.");
    return yield* stopPayment(subject.payment);
  }

  const name = nameOfTarget(request);
  const facts = yield* readFacts(subject);
  if ("payment" in subject)
    yield* checkLeft(leftOf(facts, subject.payment.id), left, subject.payment.currency);
  if (seen !== undefined && seen !== (yield* stateOf(facts)))
    return yield* staffRefusal("condition", forStaff.said("refund.changed"));
  const isRepeated = once !== null && (yield* wentBackBefore(facts, name, once));
  if (isRepeated && keep) return;
  const plan = yield* planOrRefuse(
    {
      target,
      amount: isRepeated && amount ? 0 : (amount?.minorUnits ?? null),
      currency: amount?.currency ?? null,
      keep,
      anyway: false,
    },
    facts,
  );
  // The order must already reflect the returned goods when it hears about the refund.
  yield* runTheirs(Effect.succeed(also));
  yield* carryOut(facts, plan, {
    request: crypto.randomUUID(),
    cause,
    target: name,
    once,
    asked: amount?.minorUnits ?? null,
  });
  const refundsRest = left && left.$money[0] > 0 && amount?.minorUnits === left.$money[0];
  if (keep && refundsRest && "payment" in target) yield* takenIsDecided(target.payment);
});

/** Nothing arrived yet, so nothing can go back. What still arrives goes back by itself. */
const stopPayment = Effect.fnUntraced(function* (payment: Payment) {
  const { sql, payments, subscriptions, attempts, watched, note } = yield* Books;
  const plan = yield* subscriptions.one(payment.subscriptionId);
  const one = plan?.nextPayment === payment.id ? plan : null;
  if (one?.state === "waiting") return yield* endNow(one, "refunded");
  if (one?.state === "active") {
    yield* stopRenewing(one);
    return yield* closeNextPayment(one);
  }
  yield* payments.close(payment.id, "cancelled");
  yield* freePlaces(payment);
  for (const { id } of yield* attempts.find(sql`payment_id = ${payment.id} AND ${watched}`))
    yield* doAt(settleJob, id);
  yield* note({ payment: payment.id }, { _tag: "cancelled_unpaid" });
});
