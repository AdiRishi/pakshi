import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { again, Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import { newRefund, type Attempt, type Payment } from "../books/rows.ts";
import { moneyText } from "../money-text.ts";
import type { TakenBack } from "../provider/index.ts";
import { Providers } from "../providers.ts";
import { planReturn, planTaken } from "../rules/returns.ts";
import { carryOut } from "./carry-out.ts";
import { readFacts, type ReadFacts } from "./facts.ts";

/**
 * Compares what went back for one payment with our books. What Pakshi didn't ask for is a dispute, or
 * a refund in the provider's dashboard.
 */
export const compareTakenBack = Effect.fnUntraced(function* (attempt: Attempt) {
  if (attempt.reference === null) return;
  const provider = yield* (yield* Providers).get(attempt.provider);
  if (provider.account !== attempt.account) return;
  const all = yield* provider.takenBack(attempt.reference);
  for (const taken of all) yield* again(writeDown(attempt, taken));
});

const writeDown = Effect.fnUntraced(function* (attempt: Attempt, taken: TakenBack) {
  const { sql, save, payments, refunds, note, alertStaff } = yield* Books;
  const [known] = yield* refunds.find(
    sql`attempt_id = ${attempt.id} AND (id = ${taken.id} OR name = ${taken.id})`,
  );
  const payment = yield* payments.one(attempt.paymentId);
  if (known || !payment) return;

  const { minor, currency } = taken.amount;
  const amount = moneyText(taken.amount, "en");
  const isDispute = taken.why === "dispute";
  const why = isDispute
    ? `The buyer asked their bank for ${amount}, and the bank took it.`
    : `${amount} went back in ${attempt.provider}'s dashboard.`;
  const row = refunds.insert(
    newRefund({
      id: taken.id,
      request: taken.id,
      paymentId: payment.id,
      source: payment.id,
      attemptId: attempt.id,
      amount: minor,
      currency,
      kind: isDispute ? "dispute" : "dashboard",
      why,
      state: "done",
      lookAt: null,
      createdAt: yield* Clock.currentTimeMillis,
      doneAt: taken.at.getTime(),
    }),
  );
  // It was a second payment for the same thing, or one that went back already.
  if (payment.paidBy !== attempt.id || payment.state !== "paid") return yield* save(together(row));

  const holders = yield* sql<{ payment: string; amount: number }>`
    SELECT payment_id AS payment, amount FROM payments_holdings
    WHERE source = ${payment.id} AND amount > 0 ORDER BY payment_id`;
  const { lost, isOver } = planTaken(payment.id, holders, minor);
  const total = lost.reduce((sum, one) => sum + one.amount, 0);
  const facts = without(yield* readFacts({ payment }), payment, lost);
  const everything = {
    target: { payment: payment.id },
    amount: null,
    currency: null,
    keep: false,
    anyway: true,
  };
  const plan = isOver
    ? planReturn(everything, facts)
    : { parts: [], removes: [], closes: [], ends: [] };
  if ("refused" in plan) return yield* Effect.die(new Error(`Nothing refuses it: ${plan.refused}`));
  yield* save(
    together(
      yield* carryOut(facts, plan, {
        request: taken.id,
        why,
        target: payment.id,
        once: null,
        asked: null,
        alreadyBack: { source: payment.id, amount: total },
      }),
      sql`UPDATE payments SET refunded = refunded + ${total}, version = version + 1
        WHERE id = ${payment.id}`,
      row,
      lost.map(
        (one) => sql`UPDATE payments_holdings SET amount = amount - ${one.amount}
          WHERE payment_id = ${one.payment} AND source = ${payment.id}`,
      ),
      yield* note({ payment: payment.id }, why),
      isDispute &&
        (yield* alertStaff(
          `dispute:${taken.id}`,
          { payment: payment.id },
          `${why} You can answer it at the payment provider.${isOver ? "" : " They keep what they bought."}`,
        )),
    ),
  );
});

/** The same facts, after the bank has taken this money. */
const without = (
  facts: ReadFacts,
  { id }: Payment,
  lost: readonly { readonly payment: string; readonly amount: number }[],
): ReadFacts => ({
  ...facts,
  payments: facts.payments.map((one) => {
    const gone = lost.find(({ payment }) => payment === one.id)?.amount ?? 0;
    return {
      ...one,
      holdings: one.holdings.flatMap((holding) => {
        const amount = holding.amount - (holding.source === id ? gone : 0);
        return amount > 0 ? [{ ...holding, amount }] : [];
      }),
    };
  }),
});
