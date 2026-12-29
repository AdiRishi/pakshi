import { records } from "@repo/data/contract";
import type { WireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import {
  ask,
  Call,
  hash,
  isOneOf,
  Refusal,
  rowsOf,
  staffRefusal,
  transaction,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import { keptOnce } from "../books/names.ts";
import { requireSinglePayment } from "../books/order.ts";
import type { Cause, Payment } from "../books/rows.ts";
import type { payments } from "../contract/index.ts";
import { doAt, settleJob } from "../jobs.ts";
import { Amount } from "../provider/values.ts";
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
import { askFirst, recoveredTransfers } from "./ask-first.ts";
import { carryOut, planOrRefuse } from "./carry-out.ts";
import { takenIsDecided } from "./decide.ts";
import { readFacts } from "./facts.ts";
import { holdRestored } from "./outcome.ts";

const RefundTerms = Schema.Struct({ amount: Schema.NullOr(Amount), keep: Schema.Boolean });
const sameTerms = Schema.toEquivalence(RefundTerms);
const storedTerms = Schema.fromJsonString(RefundTerms);
const writeTerms = Schema.encodeSync(storedTerms);
const readRequests = rowsOf(Schema.Struct({ terms: storedTerms }));

export type RefundRequest = typeof RefundTerms.Type & {
  readonly target: { readonly payment: string } | { readonly record: RecordName };
  readonly once: string | null;
  readonly cause: Cause;
  /** The hash from `stateOf` binds approval to the facts staff reviewed. */
  readonly seen?: string;
  /** The balance at review lets staff see how much has since been refunded. */
  readonly left?: WireMoney;
};

export const stateOf = ({ goes, payments, subscriptions }: ReturnFacts) =>
  hash(JSON.stringify([goes, payments, subscriptions]));

export const leftOf = ({ payments }: ReturnFacts, id: string) =>
  totalOf(payments.find((one) => one.id === id)?.holdings ?? []);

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
    const { payments } = yield* Books;
    const found = yield* payments.one(payment);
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

/** A delayed notice can hide a refund that the provider already processed. */
export const startRefund = Effect.fnUntraced(function* (request: RefundRequest) {
  const subject = yield* subjectOf(request);
  if (!subject) return;
  const { once, keep, amount } = request;
  const review =
    once === null
      ? undefined
      : { target: nameOfTarget(request), once, checkDecision: !keep || !amount };
  const manual = isArrived(subject) ? yield* askFirst(yield* readFacts(subject), review) : [];
  yield* transaction(
    Effect.gen(function* () {
      if (!request.keep && "payment" in subject) yield* requireSinglePayment(subject.payment);
      const id = yield* refundOnce(request);
      if (!id || !manual.length) return;
      // Restoring a merchant connection before the job runs must not release a manual transfer.
      const { sql, refunds } = yield* Books;
      const held = yield* refunds.find(
        sql`request = ${id} AND ${isOneOf(sql, "attempt_id", manual)}`,
      );
      for (const row of held) yield* holdRestored(row, true);
    }),
  );
});

/**
 * Call before closing or replacing an open payment. This asks providers to close checkout
 * pages and accounts for late payments. If it returns `false`, wait for provider confirmation.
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

/** Recheck inside the transaction because the buyer may have paid since the last lookup. */
export const closeUnpaid = Effect.fnUntraced(function* (id: string) {
  const { payments } = yield* Books;
  const payment = yield* payments.one(id);
  if (payment?.state === "open") yield* stopPayment(payment);
}, transaction);

const noPayment = new Refusal({
  code: "not_found",
  message: "There is no payment with this ID.",
});
// A missing record and one the visitor cannot access must look the same.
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

export const savedRefund = Effect.fnUntraced(function* (target: string, once: string) {
  const { sql } = yield* Books;
  const [saved] = yield* readRequests(sql`SELECT terms FROM payments_refund_requests
    WHERE target = ${target} AND once = ${yield* keptOnce(once)}`);
  return saved?.terms ?? null;
});

// A cancellation can have no transfers, and a single decision can span several cards.
const saveRequest = Effect.fnUntraced(function* (request: RefundRequest) {
  const id = crypto.randomUUID();
  const { once, amount, keep } = request;
  if (once !== null) {
    const { sql } = yield* Books;
    yield* sql`INSERT INTO payments_refund_requests (target, once, request, terms)
      VALUES (${nameOfTarget(request)}, ${yield* keptOnce(once)}, ${id}, ${writeTerms({ amount, keep })})`;
  }
  return id;
});

const differentRefund = new Refusal({
  code: "invalid",
  message: "This refund name was used with different instructions.",
  fix: "Use the original amount, currency and keep choice. Choose another name only for a separate refund.",
  says: forStaff.said("refund.doneBefore"),
});

const subjectOf = Effect.fnUntraced(function* (request: RefundRequest) {
  const { target, amount, once } = request;
  if (once !== null) {
    const before = yield* savedRefund(nameOfTarget(request), once);
    if (before && !sameTerms(before, request)) return yield* differentRefund;
    if (before) return null;
  }

  if ("record" in target) {
    const found = yield* ask(records, "find", target.record);
    if (!found) return yield* noRecord(target.record);
    // A deleted record counts as cancelled, so a retry must not refund it again.
    return found.isDeleted ? null : (target satisfies Subject);
  }
  const { payments } = yield* Books;
  const payment = yield* payments.one(target.payment);
  const { extension } = yield* Call;
  if (!payment || payment.extension !== extension) return yield* noPayment;
  const wantsNothing =
    amount === null ? payment.refunded === payment.amount : amount.minorUnits === 0;
  // Refunding the full amount can leave the purchase active.
  const isDone = payment.state === "paid" && wantsNothing && payment.cancelledAt !== null;
  return isDone ? null : ({ payment } satisfies Subject);
});

/** Check the provider first, then reserve the refund inside the caller's transaction. */
export const refundOnce = Effect.fnUntraced(function* (request: RefundRequest) {
  const { target, amount, keep, once, cause, seen, left } = request;
  const subject = yield* subjectOf(request);
  if (!subject) return;
  if ("payment" in subject && !isArrived(subject)) {
    if (subject.payment.state === "closed") return;
    if (amount !== null) return yield* invalid("The money for this payment hasn't arrived yet.");
    yield* saveRequest(request);
    return yield* stopPayment(subject.payment);
  }

  const name = nameOfTarget(request);
  const facts = yield* readFacts(subject);
  if ("payment" in subject)
    yield* checkLeft(leftOf(facts, subject.payment.id), left, subject.payment.currency);
  if (seen !== undefined && seen !== (yield* stateOf(facts)))
    return yield* staffRefusal("condition", forStaff.said("refund.changed"));
  const transfers = once === null ? [] : yield* recoveredTransfers(facts, name, once);
  if (transfers.length) {
    const confirmed = totalOf(transfers);
    if (
      amount &&
      (confirmed > amount.minorUnits || transfers.some((one) => one.currency !== amount.currency))
    )
      return yield* differentRefund;
    if (amount && confirmed < amount.minorUnits)
      return yield* staffRefusal("condition", forStaff.said("refund.partialEvidence"));
    // The bank can confirm money, but it cannot confirm a cancellation or the original balance.
    if (!keep || !amount)
      return yield* staffRefusal("condition", forStaff.said("refund.missingTerms"));
    return;
  }
  const plan = yield* planOrRefuse(
    {
      target,
      amount: amount?.minorUnits ?? null,
      currency: amount?.currency ?? null,
      keep,
      anyway: false,
    },
    facts,
  );
  const requestId = yield* saveRequest(request);
  yield* carryOut(facts, plan, { request: requestId, cause, target: name, once });
  const refundsRest = left && left.$money[0] > 0 && amount?.minorUnits === left.$money[0];
  if (keep && refundsRest && "payment" in target) yield* takenIsDecided(target.payment);
  return requestId;
});

// A cancelled payment can still settle. Keep watching for money to refund.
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
