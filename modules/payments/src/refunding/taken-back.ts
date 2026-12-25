import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { again, Books } from "../books/books.ts";
import type { Attempt, Payment } from "../books/rows.ts";
import { moneyText } from "../money-text.ts";
import type { TakenBack } from "../provider/index.ts";
import { Providers } from "../providers.ts";
import { take, totalOf } from "../rules/money.ts";
import { planReturn } from "../rules/returns.ts";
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
  const books = yield* Books;
  const { sql, batch, now, insert, note, alertStaff } = books;
  const known = yield* books.refunds(
    sql`attempt_id = ${attempt.id} AND (id = ${taken.id} OR name = ${taken.id})`,
  );
  const payment = attempt.paymentId === null ? null : yield* books.payment(attempt.paymentId);
  if (known.length || !payment) return;

  const isCounted = payment.paidBy === attempt.id && payment.state === "paid";
  const { minor, currency } = taken.amount;
  const sum = moneyText({ minor, currency }, "en");
  const row = insert("payments_refunds", {
    id: taken.id,
    request: taken.id,
    paymentId: payment.id,
    source: payment.id,
    attemptId: attempt.id,
    amount: minor,
    currency,
    why: taken.why,
    target: null,
    once: null,
    asked: null,
    state: "done",
    name: taken.id,
    tries: 0,
    reason: null,
    lookAt: null,
    createdAt: now,
    doneAt: taken.at.getTime(),
  });
  if (!isCounted) return yield* batch([row]);

  const all = yield* sql<{ payment_id: string; amount: number }>`SELECT payment_id, amount
    FROM payments_holdings WHERE source = ${payment.id} AND amount > 0
    ORDER BY payment_id = ${payment.id} DESC`;
  // Its own money goes first, and then what it gave to a later plan as credit.
  const lost = take(
    all.map((holding) => ({ source: holding.payment_id, amount: holding.amount })),
    minor,
  );
  const own = all.find(({ payment_id: id }) => id === payment.id)?.amount ?? 0;
  const isAll = minor >= own;
  const words =
    taken.why === "dispute"
      ? `The buyer asked their bank for ${sum}, and the bank took it.`
      : `${sum} went back in ${attempt.provider}'s dashboard.`;
  const statements: Statement<object>[] = [
    row,
    ...lost.map(
      ({ source: holder, amount }) => sql<object>`UPDATE payments_holdings
        SET amount = amount - ${amount} WHERE payment_id = ${holder} AND source = ${payment.id}`,
    ),
    note({ payment: payment.id }, words),
    ...(taken.why === "dispute"
      ? [
          alertStaff(
            `dispute:${taken.id}`,
            { payment: payment.id },
            `${words} You can answer it at the payment provider.${isAll ? "" : " They keep what they bought."}`,
          ),
        ]
      : []),
  ];
  const facts = yield* readFacts(books, { payment });
  const left = without(facts, payment, lost);
  const plan = isAll
    ? planReturn(
        {
          target: { payment: payment.id },
          amount: null,
          currency: null,
          keep: false,
          anyway: true,
        },
        left,
      )
    : { parts: [], removes: [], closes: [], ends: [] };
  if ("refused" in plan) return yield* Effect.die(new Error(`Nothing refuses it: ${plan.refused}`));
  const followed = yield* carryOut(books, left, plan, {
    request: taken.id,
    why: words,
    target: payment.id,
    once: null,
    asked: null,
    alreadyBack: { source: payment.id, amount: totalOf(lost) },
  });
  yield* batch([
    ...followed,
    sql`UPDATE payments SET refunded = refunded + ${totalOf(lost)}, version = version + 1
      WHERE id = ${payment.id}`,
    ...statements,
  ]);
});

/** The same facts, after the bank has taken this money. */
const without = (
  facts: ReadFacts,
  { id }: Payment,
  lost: readonly { readonly source: string; readonly amount: number }[],
): ReadFacts => ({
  ...facts,
  payments: facts.payments.map((one) => {
    const gone = lost.find(({ source: holder }) => holder === one.id)?.amount ?? 0;
    return {
      ...one,
      holdings: one.holdings.flatMap((holding) => {
        const amount = holding.amount - (holding.source === id ? gone : 0);
        return amount > 0 ? [{ ...holding, amount }] : [];
      }),
    };
  }),
});
