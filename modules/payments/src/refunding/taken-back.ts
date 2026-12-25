import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { again, Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import { names } from "../books/names.ts";
import { newRefund, type Attempt, type Cause, type Payment, type Refund } from "../books/rows.ts";
import type { TakenBack } from "../provider/index.ts";
import { Providers } from "../providers.ts";
import { announce } from "../receipts/announce.ts";
import { pausePlans, takenAlert, takenIsDecided } from "./decide.ts";
import { takeOut } from "./what-is-gone.ts";

/**
 * Compares what went back for one payment with our books. What Pakshi didn't ask for is a dispute, or
 * a refund in the provider's dashboard.
 */
export const compareTakenBack = Effect.fnUntraced(function* (attempt: Attempt) {
  if (attempt.reference === null) return;
  const provider = yield* (yield* Providers).get(attempt.provider);
  if (provider.account !== attempt.account) return;
  const all = yield* provider.takenBack(attempt.reference);
  for (const taken of all) yield* again(writeDown(attempt, taken, provider.name));
});

/**
 * Takes money that is gone out of the books, and asks staff what that means for what was bought. It
 * cancels nothing and gives nothing else back.
 */
const takeAway = Effect.fnUntraced(function* (
  attempt: Attempt,
  payment: Payment,
  { id, amount }: TakenBack,
  cause: Cause,
) {
  const { alertStaff } = yield* Books;
  // Otherwise it was a second payment for the same thing, or one that went back already.
  const isTheirs = payment.paidBy === attempt.id && payment.state === "paid";
  const gone = isTheirs ? yield* takeOut(payment, amount.minor) : null;
  const paused = gone && (yield* pausePlans(payment.id));
  const total = gone?.total ?? 0;
  return {
    total,
    change: together(
      gone && gone.change,
      paused && paused.change,
      yield* alertStaff(
        takenAlert(id),
        { payment: payment.id },
        {
          _tag: "taken_back",
          cause,
          pauses: paused?.pauses ?? false,
          beyond: total < amount.minor,
        },
      ),
    ),
  };
});

const writeDown = Effect.fnUntraced(function* (
  attempt: Attempt,
  taken: TakenBack,
  provider: string,
) {
  const { sql, save, payments, refunds, note } = yield* Books;
  const payment = yield* payments.one(attempt.paymentId);
  if (!payment) return;
  const [known] = yield* refunds.find(
    sql`attempt_id = ${attempt.id} AND (id = ${taken.id} OR name = ${taken.id})`,
  );
  if (known) return yield* writeDecision(known, taken);
  // The owner has the money of a dispute that they won.
  if (taken.decided === "won") return;

  const { id, amount } = taken;
  const about = { payment: payment.id };
  const cause = causeOf(taken, provider, (yield* names).isOurs(id));
  const { total, change } = yield* takeAway(attempt, payment, taken, cause);
  const createdAt = yield* Clock.currentTimeMillis;
  const refund = newRefund({
    id,
    request: id,
    paymentId: payment.id,
    source: payment.id,
    attemptId: attempt.id,
    amount: amount.minor,
    currency: amount.currency,
    kind: kinds[cause._tag],
    cause,
    state: "done",
    lookAt: null,
    createdAt,
    doneAt: taken.at.getTime(),
  });
  yield* save(
    together(
      yield* note(about, { _tag: "taken_back", cause }),
      change,
      refunds.insert(refund),
      total > 0 &&
        (yield* announce("refunded", [id, payment.id], about, {
          amount: total,
          disputed: cause._tag === "dispute",
        })),
    ),
  );
});

const kinds = { dispute: "dispute", dashboard: "dashboard", forgotten: "asked" } as const;

const causeOf = ({ why, amount, decided }: TakenBack, provider: string, isOurs: boolean) => {
  if (why === "dispute") return { _tag: "dispute", amount, decided } as const;
  return { _tag: isOurs ? "forgotten" : "dashboard", amount, provider } as const;
};

/** A bank takes weeks for this, and an appeal can change what it said. */
const writeDecision = Effect.fnUntraced(function* (
  { id, paymentId, cause }: Refund,
  { decided }: TakenBack,
) {
  if (cause._tag !== "dispute" || decided === null || cause.decided === decided) return;
  const { sql, save, changedIf, refunds, note } = yield* Books;
  yield* save(
    together(
      {
        checks: [
          changedIf(sql`SELECT 1 FROM payments_refunds
            WHERE id = ${id} AND cause ->> 'decided' IS NOT ${cause.decided}`),
        ],
        writes: [],
      },
      refunds.update(id, { cause: { ...cause, decided } }),
      yield* note(
        { payment: paymentId },
        {
          _tag: "dispute_decided",
          refund: id,
          amount: cause.amount,
          before: cause.decided,
          decided,
        },
      ),
      decided === "won"
        ? yield* takenIsDecided(paymentId, { only: takenAlert(id) })
        : sql`UPDATE payments_attention SET alert = json_set(alert, '$.cause.decided', ${decided})
            WHERE about = ${takenAlert(id)} AND solved_at IS NULL`,
    ),
  );
});
