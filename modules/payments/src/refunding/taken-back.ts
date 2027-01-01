import { exact } from "@repo/definition/numbers/server";
import { isOneOf, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books, restoreGeneration } from "../books/books.ts";
import { markedByHand, names } from "../books/names.ts";
import { newRefund, type Attempt, type Payment, type Refund } from "../books/rows.ts";
import type { Amount, PaymentProvider, TakenBack } from "../provider/index.ts";
import { lookRefund, Providers, readTakenBack } from "../providers.ts";
import { announceRefund } from "../receipts/announce.ts";
import { tellOrder } from "../settling/order-changed.ts";
import { pausePlans, takenAlert, takenIsDecided } from "./decide.ts";
import { isUnsent, linkToOurs, noLongerInDoubt, refundAlert, type Sent } from "./link.ts";
import { laterRetry, record, sumOf, writeAnswer } from "./outcome.ts";
import { confirmDashboard } from "./transfers.ts";
import { putBack, reserveReturn, takeOut } from "./what-is-gone.ts";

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
  const all = yield* readTakenBack(provider, attempt.reference, attempt.currency);
  const write = (taken: TakenBack) => writeDown(provider, attempt, taken, marking);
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
  if (all.some(takesMoney)) {
    yield* findReturned(provider, attempt, all);
    // Identify our retries before a dashboard return of the same amount can claim them.
    const { isOurs } = yield* names;
    for (const taken of all)
      if (taken.why === "refund" && isOurs(taken.id) && takesMoney(taken))
        yield* transaction(recoverRetry(attempt, taken, provider));
  }
  for (const taken of all)
    if (
      taken.why === "refund" &&
      rows.some(({ name, state }) => name === taken.id && state !== "done")
    )
      yield* transaction(findSent(provider, attempt.id, taken));
  for (const taken of all) yield* write(taken);
});

/** A refund that we sent is done, although its answer or its notice got lost. */
const findSent = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  attemptId: string,
  { id, amount, at }: TakenBack,
) {
  const row = yield* (yield* Books).refunds.named(attemptId, id);
  if (row && row.state !== "done") yield* record(row, { state: "done", amount, at }, provider.name);
});

/** A bank can have sent our refund back, and then what is new stands for that one. */
const findReturned = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  { id, reference }: Attempt,
  all: readonly TakenBack[],
) {
  if (!provider.refunds || reference === null) return;
  const { sql, refunds } = yield* Books;
  const listed = all.map((taken) => taken.id);
  const missing = yield* refunds.find(sql`attempt_id = ${id} AND kind IN ('asked', 'undelivered')
    AND state IN ('done', 'processing') AND counts_at IS NOT NULL
    AND NOT ${isOneOf(sql, "name", listed)}`);
  for (const row of missing) {
    const asked = { id: row.name, payment: reference, amount: sumOf(row) };
    const standing = yield* lookRefund(provider, asked);
    // If somebody was faster, they have asked the provider too.
    if (standing?.state === "failed") yield* writeAnswer(row, record(row, standing, provider.name));
  }
});

const nameOf = ({ id: refund, cause, createdAt: since }: Refund) => ({ refund, cause, since });

/** What is known before the books change: the attempt, its provider, and what that has said. */
interface Asked {
  readonly provider: PaymentProvider;
  readonly attempt: Attempt;
  readonly marking: string | null;
  readonly sent: ReadonlyMap<string, Sent>;
}

/**
 * Takes money that is gone out of the books, and asks staff what that means for what was bought. It
 * cancels nothing and gives nothing else back.
 */
const takeAway = Effect.fnUntraced(function* (
  { provider, attempt, ...asked }: Asked,
  payment: Payment,
  { id, name }: Pick<Refund, "id" | "name">,
  cause: ReturnType<typeof causeOf>,
) {
  const { note, alertStaff } = yield* Books;
  const { amount } = cause;
  const about = { payment: payment.id };
  // Otherwise it was a second payment for the same thing, or one that went back already.
  const isTheirs = payment.paidBy === attempt.id && payment.state === "paid";
  const restored =
    cause._tag === "dashboard" && isTheirs ? yield* restoredTransfer(attempt, amount) : null;
  // A restored transfer cannot claim a return while a current refund could still go out.
  const linked = yield* linkToOurs(attempt, amount, cause, asked, restored);
  const { rest, countsAt, inDoubt, took } = linked;
  if (restored && !took.length)
    return yield* checkTransfer(restored, { id: name, amount }, provider);
  const gone = rest > 0 && isTheirs ? yield* takeOut(payment, rest) : { took: [], total: 0 };
  const pauses = rest > 0 && isTheirs && (yield* pausePlans(payment.id));
  if (rest < amount.minorUnits)
    yield* note(about, {
      _tag: "counted",
      amount: { ...amount, minorUnits: exact(amount.minorUnits).minus(rest).units },
    });
  if (inDoubt) {
    const held = inDoubt.marked.state !== "done";
    if (held) yield* awaitDecision(inDoubt.marked);
    yield* alertStaff(`which:${id}:${inDoubt.marked.id}:${inDoubt.owed.id}`, about, {
      _tag: "which_refund",
      held,
      taken: name,
      amount,
      provider: provider.name,
      marked: nameOf(inDoubt.marked),
      owed: nameOf(inDoubt.owed),
    });
  }
  if (rest > 0)
    yield* alertStaff(takenAlert(id), about, {
      _tag: "taken_back",
      cause,
      pauses,
      beyond: gone.total < rest,
    });
  return { total: gone.total, countsAt, took: [...took, ...gone.took] };
});

const recoverRetry = Effect.fnUntraced(function* (
  attempt: Attempt,
  taken: TakenBack,
  provider: PaymentProvider,
) {
  const { sql, refunds } = yield* Books;
  const candidates = yield* refunds.find(sql`attempt_id = ${attempt.id}
    AND generation <> (${restoreGeneration(sql)}) AND state <> 'done'`);
  for (const row of candidates) {
    const failures = yield* laterRetry(row, taken.id);
    if (failures === null) continue;
    const retry = { name: taken.id, failures };
    yield* refunds.update(row.id, retry);
    return yield* record(
      { ...row, ...retry },
      { state: "done", amount: taken.amount, at: taken.at },
      provider.name,
    );
  }
});

// A held alternative looks settled while staff decide. A second return can still cover it.
const restoredTransfer = Effect.fnUntraced(function* (attempt: Attempt, amount: Amount) {
  const { sql, refunds } = yield* Books;
  const candidates = yield* refunds.find(sql`attempt_id = ${attempt.id}
    AND generation <> (${restoreGeneration(sql)}) AND kind IN ('asked', 'undelivered')
    AND amount = ${amount.minorUnits}
    AND (state IN ('asked', 'by_hand', 'failed') OR (state = 'done' AND counts_at IS NOT NULL)
      OR id IN (SELECT alert ->> '$.marked.refund' FROM payments_attention
        WHERE solved_at IS NULL AND alert ->> 'held' = 1))`);
  for (const row of candidates)
    if (row.state !== "done" || row.countsAt === null || (yield* markedByHand(row))) return row;
  return null;
});

// The dashboard entry carries the amount until staff identify the refund.
const awaitDecision = Effect.fnUntraced(function* (row: Refund) {
  const { refunds, solved } = yield* Books;
  yield* refunds.update(row.id, {
    state: "done",
    lookAt: null,
    countsAt: null,
    doneAt: row.state === "done" ? row.doneAt : null,
  });
  yield* solved(refundAlert(row.id));
});

const checkTransfer = Effect.fnUntraced(function* (
  row: Refund,
  taken: Pick<TakenBack, "id" | "amount">,
  provider: PaymentProvider,
) {
  const { alertStaff } = yield* Books;
  // Count the provider movement once. Keep the possible second transfer out of
  // the available balance until staff can check the independent bank record.
  const { took } = yield* reserveReturn(row.source, row.amount);
  yield* noLongerInDoubt(row.id);
  yield* awaitDecision(row);
  yield* alertStaff(
    `match:${row.id}:${taken.id}`,
    { payment: row.source },
    {
      _tag: "refund_match",
      taken: taken.id,
      requested: row.id,
      amount: taken.amount,
      provider: provider.name,
      since: row.createdAt,
    },
  );
  return { took, total: 0, countsAt: row.countsAt };
});

/**
 * Writes down one thing that went back. If that depends on whether refunds of ours were sent, it asks
 * the provider about those first, and begins again.
 */
const writeDown = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  attempt: Attempt,
  taken: TakenBack,
  marking: string | null,
) {
  const { refunds } = yield* Books;
  const sent = new Map<string, Sent>();
  for (;;) {
    const unasked = yield* transaction(writeOnce({ provider, attempt, marking, sent }, taken)).pipe(
      Effect.as([]),
      Effect.catchTag("NotAskedYet", (error) => Effect.succeed(error.refunds)),
    );
    if (!unasked.length) return;
    for (const id of unasked) {
      const refund = yield* refunds.one(id);
      if (refund) sent.set(id, { refund, isUnsent: yield* isUnsent(provider, attempt, refund) });
    }
  }
});

const writeOnce = Effect.fnUntraced(function* (asked: Asked, taken: TakenBack) {
  const { attempt, provider } = asked;
  const { sql, payments, refunds, note } = yield* Books;
  const payment = yield* payments.one(attempt.paymentId);
  if (!payment) return;
  const [known] = yield* refunds.find(
    sql`attempt_id = ${attempt.id} AND (id = ${taken.id} OR name = ${taken.id})`,
  );
  if (known) return yield* writeDecision(asked, payment, known, taken);
  // The owner has the money of a dispute that they won.
  if (taken.decided === "won") return;

  const { id: name, amount } = taken;
  const about = { payment: payment.id };
  const { isOurs, nameFor } = yield* names;
  const cause = causeOf(taken, provider.name, isOurs(name));
  const id = cause._tag === "forgotten" ? name : yield* nameFor("taken", attempt.id, name);
  yield* note(about, { _tag: "taken_back", cause });
  const { total, took, countsAt } = yield* takeAway(asked, payment, { id, name }, cause);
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
  yield* refunds.insert({ ...refund, name, countsAt: countsAt ?? createdAt });
  if (cause._tag === "dashboard" && took.some((part) => part.refund !== null))
    yield* confirmDashboard(payment.id, name);
  if (total > 0)
    yield* announceRefund(id, payment.id, {
      amount: total,
      disputed: cause._tag === "dispute",
    });
  yield* tellOrder(payment.goods);
});

const kinds = { dispute: "dispute", dashboard: "dashboard", forgotten: "asked" } as const;

const causeOf = ({ why, amount, decided }: TakenBack, provider: string, isOurs: boolean) => {
  if (why === "dispute") return { _tag: "dispute", amount, decided } as const;
  return { _tag: isOurs ? "forgotten" : "dashboard", amount, provider } as const;
};

/** A bank takes weeks for this, and an appeal can change what it said. */
const writeDecision = Effect.fnUntraced(function* (
  asked: Asked,
  payment: Payment,
  row: Refund,
  { decided }: TakenBack,
) {
  const { id, cause } = row;
  if (cause._tag !== "dispute" || decided === null || cause.decided === decided) return;
  const { sql, refunds, note } = yield* Books;
  const { amount, decided: before } = cause;
  const now = { ...cause, decided };
  yield* note(
    { payment: payment.id },
    { _tag: "dispute_decided", refund: id, amount, before, decided },
  );
  if (decided === "won") {
    yield* winBack(payment, row);
    yield* refunds.update(id, { cause: now, took: [] });
    return yield* tellOrder(payment.goods);
  }
  if (before === "won") {
    const { took } = yield* takeAway({ ...asked, marking: null }, payment, row, now);
    yield* refunds.update(id, { cause: now, took });
    return yield* tellOrder(payment.goods);
  }
  yield* refunds.update(id, { cause: now });
  yield* sql`UPDATE payments_attention
    SET alert = json_set(alert, '$.cause.decided', ${decided})
    WHERE about = ${takenAlert(id)} AND solved_at IS NULL`;
});

/** The sale is as it was. If a person has cancelled it, staff decide about the money. */
const winBack = Effect.fnUntraced(function* (payment: Payment, row: Refund) {
  const { alertStaff } = yield* Books;
  const about = takenAlert(row.id);
  const kept = yield* putBack(payment, row);
  yield* takenIsDecided(payment.id, about);
  const amount = { minorUnits: kept, currency: row.currency };
  if (payment.cancelledAt !== null && kept > 0)
    yield* alertStaff(about, { payment: payment.id }, { _tag: "won_back", amount });
});
