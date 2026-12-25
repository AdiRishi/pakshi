import { Records, refusalOf } from "@repo/data";
import { Call, hash, Refusal, staffRefusal, type RuleBroken } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { again, Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import type { Cause, Payment } from "../books/rows.ts";
import type { PaymentsInput } from "../contract/index.ts";
import { actAt } from "../jobs.ts";
import { endNow } from "../renewing/over.ts";
import { closeNextPayment, stopRenewing } from "../renewing/stop.ts";
import type { ReturnFacts } from "../rules/returns.ts";
import type { RecordName } from "../rules/taking-over.ts";
import { freePlaces } from "../settling/places.ts";
import { invalid, nameOf } from "../starting/sale.ts";
import { askFirst, wentBackBefore } from "./ask-first.ts";
import { carryOut, planOrRefuse } from "./carry-out.ts";
import { readFacts } from "./facts.ts";

/** What the site or a member of staff asks for. */
export interface RefundRequest {
  readonly target: { readonly payment: string } | { readonly record: RecordName };
  readonly amount: { readonly minor: number; readonly currency: string } | null;
  readonly keep: boolean;
  readonly once: string | null;
  readonly cause: Cause;
  /** What `stateOf` said when staff looked. Something else since then stops the refund. */
  readonly seen?: string;
  /** What the shop saves in the same batch, such as the things that came back. */
  readonly also?: readonly Statement<object>[];
}

/** Names everything that a refund is worked out from, so that staff agree to what they saw. */
export const stateOf = ({ goes, payments, subscriptions }: ReturnFacts) =>
  hash(JSON.stringify([goes, payments, subscriptions]));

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
    cause: { _tag: "site" },
  });
});

const orRefuse = (error: RuleBroken) => {
  const refusal = refusalOf(error);
  return refusal ? Effect.fail(refusal) : Effect.die(error);
};

/** Saves a refund before any money moves. Asking again for the same changes nothing. */
export const startRefund = (request: RefundRequest) =>
  again(refundOnce(request)).pipe(Effect.catchTag("RuleBroken", orRefuse));

/** Closes a payment that nobody made. If somebody pays it at this moment, it stays as it is. */
export const closeUnpaid = (id: string) =>
  again(
    Effect.gen(function* () {
      const payment = yield* (yield* Books).payments.one(id);
      if (payment?.state === "open") yield* stopPayment(payment, false);
    }),
  ).pipe(Effect.catchTag("RuleBroken", orRefuse));

const refundOnce = Effect.fnUntraced(function* (request: RefundRequest) {
  const { target, amount, keep, once, cause, seen, also = [] } = request;
  const { sql, save, payments, refunds } = yield* Books;
  const records = yield* Records;
  const name =
    "record" in target ? `${target.record.collection} ${target.record.id}` : target.payment;
  if (once !== null) {
    const [before] = yield* refunds.find(sql`target = ${name} AND once = ${once}`);
    if (before && before.asked === (amount?.minor ?? null)) return;
    if (before)
      return yield* new Refusal({
        code: "invalid",
        message: `"${once}" went back already, with another amount.`,
        fix: "Choose another name in once if this is a second refund.",
        words: {
          en: "Your first try worked, with another amount. Close this to see what went back.",
          fr: "Votre premier essai a réussi, avec un autre montant. Fermez cette fenêtre pour voir ce qui a été remboursé.",
        },
      });
  }

  let subject: Parameters<typeof readFacts>[0];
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
    const payment = yield* payments.one(target.payment);
    const { extension } = yield* Call;
    if (!payment || payment.extension !== extension)
      return yield* new Refusal({
        code: "not_found",
        message: "There is no payment with this ID.",
      });
    if (payment.state !== "paid") return yield* stopPayment(payment, amount !== null);
    const isBack = payment.refunded > 0 && payment.refunded === payment.amount;
    // An order can still be the buyer's after all of the money went back in parts.
    const isOver = payment.goods === null || payment.cancelledAt !== null;
    if (isBack && amount === null && isOver) return;
    subject = { payment };
  }

  yield* askFirst(yield* readFacts(subject));
  const facts = yield* readFacts(subject);
  if (seen !== undefined && seen !== (yield* stateOf(facts)))
    return yield* staffRefusal("condition", {
      en: "Something changed while you were looking, for example a colleague gave money back. Look at the amounts again.",
      fr: "Quelque chose a changé entre-temps, par exemple un collègue a déjà remboursé. Vérifiez à nouveau les montants.",
    });
  const isRepeated = once !== null && (yield* wentBackBefore(facts, name, once));
  if (isRepeated && keep) return;
  const plan = yield* planOrRefuse(
    {
      target,
      amount: isRepeated && amount ? 0 : (amount?.minor ?? null),
      currency: amount?.currency ?? null,
      keep,
      anyway: false,
    },
    facts,
  );
  const change = yield* carryOut(facts, plan, {
    request: crypto.randomUUID(),
    cause,
    target: name,
    once,
    asked: amount?.minor ?? null,
  });
  yield* save(together(change, also));
});

/** Nothing arrived yet, so nothing can go back. What still arrives goes back by itself. */
const stopPayment = Effect.fnUntraced(function* (payment: Payment, isPart: boolean) {
  if (payment.state === "closed") return;
  if (isPart) return yield* invalid("The money for this payment hasn't arrived yet.");
  const { sql, save, payments, subscriptions, attempts, watched, note } = yield* Books;
  const one = yield* subscriptions.one(payment.subscriptionId);
  if (one?.state === "waiting") return yield* save(yield* endNow(one, "refunded"));
  if (one?.state === "active")
    return yield* save(together(yield* stopRenewing(one), yield* closeNextPayment(one)));
  const waiting = yield* attempts.find(sql`payment_id = ${payment.id} AND ${watched}`);
  yield* save(
    together(
      payments.change(payment, { state: "closed", closedBecause: "cancelled", heldUntil: null }),
      yield* freePlaces(payment),
      yield* Effect.forEach(waiting, ({ id }) => actAt("attempt", id)),
      yield* note({ payment: payment.id }, { _tag: "cancelled_unpaid" }),
    ),
  );
});
