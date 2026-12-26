import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { again, Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import { names } from "../books/names.ts";
import { newRefund, type Attempt, type Cause, type Payment, type Refund } from "../books/rows.ts";
import type { PaymentProvider, TakenBack } from "../provider/index.ts";
import { Providers } from "../providers.ts";
import { announce } from "../receipts/announce.ts";
import { pausePlans, takenAlert, takenIsDecided } from "./decide.ts";
import { linkToOurs } from "./link.ts";
import { record, sumOf } from "./outcome.ts";
import { putBack, takeOut } from "./what-is-gone.ts";

/**
 * Compares what went back for one payment with our books. What Pakshi didn't ask for is a dispute, or
 * a refund in the provider's dashboard. `marking` is the refund that staff say they gave back.
 */
export const compareTakenBack = Effect.fnUntraced(function* (
  attempt: Attempt,
  marking: string | null = null,
) {
  if (attempt.reference === null) return;
  const provider = yield* (yield* Providers).get(attempt.provider);
  if (provider.account !== attempt.account) return;
  const all = yield* provider.takenBack(attempt.reference);
  const write = (taken: TakenBack) => again(writeDown(provider, attempt, taken, marking));
  // What is new can stand for a refund that is owed, so the books say first which ones are: a dispute
  // that was won makes one owed again, a bank can have returned one, and one can be out already.
  for (const taken of all) if (taken.decided === "won") yield* write(taken);
  const { sql, refunds } = yield* Books;
  const rows = yield* refunds.find(sql`attempt_id = ${attempt.id}`);
  const takesMoney = ({ id, decided }: TakenBack) => {
    const known = rows.find((row) => row.id === id || row.name === id);
    if (!known) return decided !== "won";
    return known.cause._tag === "dispute" && known.cause.decided === "won" && decided === "lost";
  };
  if (all.some(takesMoney)) yield* findReturned(provider, attempt, all);
  for (const taken of all)
    if (rows.some(({ name, state }) => name === taken.id && state !== "done"))
      yield* again(findSent(provider, taken));
  for (const taken of all) yield* write(taken);
});

/** A refund that we sent is done, although its answer or its notice got lost. */
const findSent = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  { id, amount, at }: TakenBack,
) {
  const { sql, refunds } = yield* Books;
  const [row] = yield* refunds.find(sql`name = ${id} AND state <> 'done'`);
  if (row) yield* record(row, { state: "done", amount, at }, provider.name);
});

/** A bank can have sent our refund back, and then what is new stands for that one. */
const findReturned = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  { id, reference }: Attempt,
  all: readonly TakenBack[],
) {
  if (!provider.refunds || reference === null) return;
  const { sql, refunds } = yield* Books;
  const listed = JSON.stringify(all.map((taken) => taken.id));
  const missing = yield* refunds.find(sql`attempt_id = ${id} AND kind IN ('asked', 'undelivered')
    AND state IN ('done', 'processing') AND counts_at IS NOT NULL
    AND name NOT IN (SELECT value FROM json_each(${listed}))`);
  for (const row of missing) {
    const asked = { id: row.name, payment: reference, amount: sumOf(row) };
    const standing = yield* provider.lookRefund(asked);
    if (standing?.state === "failed") yield* record(row, standing, provider.name);
  }
});

const whichAlert = (id: string) => `which:${id}`;
const nameOf = ({ id: refund, cause, createdAt: since }: Refund) => ({ refund, cause, since });

/**
 * Takes money that is gone out of the books, and asks staff what that means for what was bought. It
 * cancels nothing and gives nothing else back.
 */
const takeAway = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  attempt: Attempt,
  payment: Payment,
  { id, amount }: Pick<TakenBack, "id" | "amount">,
  cause: Cause,
  marking: string | null,
) {
  const { note, alertStaff } = yield* Books;
  const about = { payment: payment.id };
  const { rest, countsAt, inDoubt, ...link } = yield* linkToOurs(
    provider,
    attempt,
    amount,
    cause,
    marking,
  );
  // Otherwise it was a second payment for the same thing, or one that went back already.
  const isTheirs = payment.paidBy === attempt.id && payment.state === "paid";
  const gone = rest > 0 && isTheirs ? yield* takeOut(payment, rest) : null;
  const paused = gone && (yield* pausePlans(payment.id));
  const total = gone?.total ?? 0;
  return {
    total,
    countsAt,
    took: [...link.took, ...(gone?.took ?? [])],
    change: together(
      gone && gone.change,
      link.change,
      paused && paused.change,
      rest < amount.minorUnits &&
        (yield* note(about, {
          _tag: "counted",
          amount: { ...amount, minorUnits: amount.minorUnits - rest },
        })),
      inDoubt &&
        (yield* alertStaff(whichAlert(id), about, {
          _tag: "which_refund",
          taken: id,
          amount,
          provider: provider.name,
          marked: nameOf(inDoubt.marked),
          owed: nameOf(inDoubt.owed),
        })),
      rest > 0 &&
        (yield* alertStaff(takenAlert(id), about, {
          _tag: "taken_back",
          cause,
          pauses: paused?.pauses ?? false,
          beyond: total < rest,
        })),
    ),
  };
});

const writeDown = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  attempt: Attempt,
  taken: TakenBack,
  marking: string | null,
) {
  const { sql, save, payments, refunds, note } = yield* Books;
  const payment = yield* payments.one(attempt.paymentId);
  if (!payment) return;
  const [known] = yield* refunds.find(
    sql`attempt_id = ${attempt.id} AND (id = ${taken.id} OR name = ${taken.id})`,
  );
  if (known) return yield* writeDecision(provider, attempt, payment, known, taken);
  // The owner has the money of a dispute that they won.
  if (taken.decided === "won") return;

  const { id, amount } = taken;
  const about = { payment: payment.id };
  const cause = causeOf(taken, provider.name, (yield* names).isOurs(id));
  const { total, took, countsAt, change } = yield* takeAway(
    provider,
    attempt,
    payment,
    taken,
    cause,
    marking,
  );
  const createdAt = yield* Clock.currentTimeMillis;
  const refund = newRefund({
    id,
    request: id,
    paymentId: payment.id,
    source: payment.id,
    attemptId: attempt.id,
    amount: amount.minorUnits,
    currency: amount.currency,
    kind: kinds[cause._tag],
    cause,
    state: "done",
    lookAt: null,
    createdAt,
    doneAt: taken.at.getTime(),
    took,
  });
  yield* save(
    together(
      yield* note(about, { _tag: "taken_back", cause }),
      change,
      refunds.insert({ ...refund, countsAt: countsAt ?? createdAt }),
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
  provider: PaymentProvider,
  attempt: Attempt,
  payment: Payment,
  row: Refund,
  { decided }: TakenBack,
) {
  const { id, cause } = row;
  if (cause._tag !== "dispute" || decided === null || cause.decided === decided) return;
  const { sql, save, changedIf, refunds, note } = yield* Books;
  const { amount, decided: before } = cause;
  const now = { ...cause, decided };
  const { took, change } =
    decided === "won"
      ? yield* winBack(payment, row)
      : before === "won"
        ? yield* takeAway(provider, attempt, payment, { id, amount }, now, null)
        : {
            took: row.took,
            change: sql`UPDATE payments_attention
              SET alert = json_set(alert, '$.cause.decided', ${decided})
              WHERE about = ${takenAlert(id)} AND solved_at IS NULL`,
          };
  yield* save(
    together(
      {
        checks: [
          changedIf(sql`SELECT 1 FROM payments_refunds
            WHERE id = ${id} AND cause ->> 'decided' IS NOT ${before}`),
        ],
        writes: [],
      },
      yield* note(
        { payment: payment.id },
        { _tag: "dispute_decided", refund: id, amount, before, decided },
      ),
      change,
      refunds.update(id, { cause: now, took }),
    ),
  );
});

/** The sale is as it was. If a person has cancelled it, staff decide about the money. */
const winBack = Effect.fnUntraced(function* (payment: Payment, row: Refund) {
  const { alertStaff } = yield* Books;
  const about = takenAlert(row.id);
  const { kept, change } = yield* putBack(payment, row);
  const amount = { minorUnits: kept, currency: row.currency };
  return {
    took: [],
    change: together(
      change,
      yield* takenIsDecided(payment.id, { only: about }),
      payment.cancelledAt !== null &&
        kept > 0 &&
        (yield* alertStaff(about, { payment: payment.id }, { _tag: "won_back", amount })),
    ),
  };
});
