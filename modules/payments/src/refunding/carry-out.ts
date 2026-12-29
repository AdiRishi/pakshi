import { Access } from "@repo/access";
import { records } from "@repo/data/contract";
import { ask, isOneOf, Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { keptOnce, nameFor, nameOfOnce } from "../books/names.ts";
import { newRefund, type Cause, type Payment, type Subscription } from "../books/rows.ts";
import { runTheirs } from "../books/theirs.ts";
import { doAt, sendRefundJob } from "../jobs.ts";
import { announceRefund } from "../receipts/announce.ts";
import { endAccess } from "../renewing/access.ts";
import { endNow } from "../renewing/over.ts";
import { closeNextPayment } from "../renewing/stop.ts";
import { totalOf } from "../rules/money.ts";
import {
  planReturn,
  type ReturnPart,
  type ReturnPlan,
  type ReturnRefusal,
  type ReturnRequest,
} from "../rules/returns.ts";
import { tellOrder } from "../settling/order-changed.ts";
import { forStaff } from "../texts/staff/index.ts";
import { takenIsDecided } from "./decide.ts";
import type { ReadFacts } from "./facts.ts";

const refusals = {
  currency: [
    "This was paid in another currency.",
    "Use the currency of the payment, as in payment.amount.",
  ],
  too_much: [
    "This is more than is left of what was paid.",
    "Take payment.refunded off payment.amount first.",
  ],
  bought_together: [
    "This record was bought together with others, so nobody can say what it cost alone.",
    "Pass { amount, keep: false }, or refund the whole payment by its ID.",
  ],
  takes_others: [
    "This would also give back money from other payments for the same record.",
    "Use refund(record) to cancel it and give everything back, refund(record, { amount, keep: false }) to cancel it and give back this much, or { keep: true } to give back this payment alone.",
  ],
} satisfies { readonly [Name in ReturnRefusal]: readonly [message: string, fix: string] };

const refusalOfReturn = (why: ReturnRefusal) => {
  const [message, fix] = refusals[why];
  return new Refusal({
    code: "invalid",
    message,
    fix,
    ...(why === "too_much" && {
      says: forStaff.said("refund.tooMuch"),
    }),
  });
};

/** Who asked, and what for. */
export interface Asked {
  /** The same for all parts of one decision. */
  readonly request: string;
  readonly cause: Cause;
  readonly target: string;
  readonly once: string | null;
  readonly asked: number | null;
}

/** Works out what goes back, and fails with the refusal for the site. */
export const planOrRefuse = (request: ReturnRequest, facts: ReadFacts) => {
  const plan = planReturn(request, facts);
  return "refused" in plan ? Effect.fail(refusalOfReturn(plan.refused)) : Effect.succeed(plan);
};

/**
 * Everything that a refund changes, before any money moves. Records go, access and subscriptions end,
 * and each part of the money gets a job of its own.
 */
export const carryOut = Effect.fnUntraced(function* (
  { rows }: ReadFacts,
  plan: ReturnPlan,
  asked: Asked,
) {
  const { payments, note } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  yield* writeRefunds(plan.parts, asked);
  for (const id of plan.ends) {
    const one = rows.subscriptions.get(id);
    if (one) yield* endWithOlder(one, plan);
  }
  for (const id of plan.closes) yield* endOpened(rows.payments.get(id));
  if (plan.removes.length) yield* ask(records, "remove", { records: plan.removes });
  // Those whose sale is over now, and wasn't before.
  const cancelled = plan.cancels
    .flatMap((id) => rows.payments.get(id) ?? [])
    .filter(({ cancelledAt }) => cancelledAt === null);
  for (const { id } of cancelled) yield* payments.update(id, { cancelledAt: now });
  for (const id of plan.cancels) yield* takenIsDecided(id);
  yield* tellWhatWentBack(plan, asked, cancelled);
  const { cause } = asked;
  for (const [payment, parts] of Map.groupBy(plan.parts, (part) => part.payment)) {
    const from = rows.payments.get(payment);
    if (!from) return yield* Effect.die(new Error(`There is no payment ${payment}.`));
    const amount = { minorUnits: totalOf(parts), currency: from.currency };
    yield* note(
      { payment },
      cause._tag === "mistake"
        ? { _tag: "was_a_mistake", staff: cause.name, reason: cause.reason }
        : { _tag: "going_back", amount, cause },
    );
  }
  if (!plan.parts.length)
    for (const payment of plan.closes) yield* note({ payment }, { _tag: "cancelled", cause });
  const changed = [...plan.cancels, ...plan.parts.map(({ payment }) => payment)];
  const orders = new Set(changed.map((id) => rows.payments.get(id)?.goods ?? null));
  for (const order of orders) {
    if (order === null) continue;
    const part = plan.parts.find(({ payment }) => rows.payments.get(payment)?.goods === order);
    const refund =
      part && cause._tag !== "mistake"
        ? {
            request: asked.request,
            payment: part.source,
            amount: amountOf(plan.parts, part.source),
          }
        : undefined;
    yield* tellOrder(order, refund);
  }
});

/** Ends the access that was bought once. */
const endOpened = Effect.fnUntraced(function* (payment: Payment | undefined) {
  if (!payment) return;
  const { id, accountId, subscriptionId } = payment;
  if (accountId !== null && subscriptionId === null)
    yield* runTheirs((yield* Access).end({ accountId, kind: "payment", id }, "refunded"));
});

/** One event and one email for each payment that the buyer made. */
const tellWhatWentBack = Effect.fnUntraced(function* (
  { parts, removes, closes }: ReturnPlan,
  { request, cause }: Asked,
  cancelled: readonly Payment[],
) {
  const sources = new Set(parts.map(({ source }) => source));
  for (const { id, amount } of cancelled) if (amount === 0 && closes.includes(id)) sources.add(id);
  // The records come with the first event of a refund.
  let removed = removes.map((name) => ({ ...name }));
  for (const source of sources) {
    const amount = amountOf(parts, source);
    const mistaken = cause._tag === "mistake";
    const details = { removed, amount, mistaken };
    yield* announceRefund(request, source, details);
    removed = [];
  }
});

const amountOf = (parts: readonly ReturnPart[], source: string) =>
  parts.reduce((sum, part) => sum + (part.source === source ? part.amount : 0), 0);

/** Takes the money out of the books, and makes a job for each card that gets some of it. */
const writeRefunds = Effect.fnUntraced(function* (
  parts: readonly ReturnPart[],
  { request, cause, target, once, asked }: Asked,
) {
  const { sql, payments, refunds, holdings } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  // There never was any money, so nobody has to send it.
  const isDone = cause._tag === "mistake";
  const sources = yield* payments.find(
    isOneOf(
      sql,
      "id",
      parts.map(({ source }) => source),
    ),
  );
  const cards = Map.groupBy(parts, ({ source, payment }) => `${source} ${payment}`);
  for (const same of cards.values()) {
    const [first] = same;
    const source = sources.find(({ id }) => id === first?.source);
    if (!first) continue;
    if (!source?.paidBy)
      return yield* Effect.die(
        new Error(`Nobody knows who paid ${first.source}, so nothing goes back.`),
      );
    const amount = amountOf(same, source.id);
    const before = yield* refunds.find(sql`attempt_id = ${source.paidBy}`);
    const id = yield* once === null
      ? nameFor("refund", source.paidBy, before.length)
      : nameOfOnce(source.paidBy, first.payment, target, once);
    yield* holdings.take(first.payment, source.id, amount);
    yield* payments.addRefunded(source.id, amount);
    yield* refunds.insert(
      newRefund({
        id,
        request,
        paymentId: first.payment,
        source: source.id,
        attemptId: source.paidBy,
        amount,
        currency: source.currency,
        kind: "asked",
        cause,
        target,
        once: once === null ? null : yield* keptOnce(once),
        asked,
        createdAt: now,
        ...(isDone ? { state: "done", doneAt: now, lookAt: null } : { lookAt: now }),
      }),
    );
    if (!isDone) yield* doAt(sendRefundJob, id);
  }
});

/**
 * Ends a subscription because its money went back. If it waits for older ones, those whose money
 * went back end too, and the others keep their time.
 */
const endWithOlder = Effect.fnUntraced(function* (one: Subscription, plan: ReturnPlan) {
  const { sql, subscriptions } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const olds = yield* subscriptions.find(sql`replaced_by = ${one.id} AND state = 'active'`);
  const over = olds.filter(
    (old) =>
      plan.parts.some(({ payment }) => payment === old.lastPayment) ||
      plan.removes.some(({ id }) => id === old.recordId),
  );
  yield* endNow(one, "refunded", plan.removes);
  for (const old of over) {
    yield* subscriptions.update(old.id, { state: "replaced", endedAt: now, nextAt: null });
    yield* closeNextPayment(old);
    yield* endAccess(old, "refunded");
  }
});
