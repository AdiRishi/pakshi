import { Access } from "@repo/access";
import { Records, type RecordName } from "@repo/data";
import { Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { together, type Change } from "../books/change.ts";
import { nameFor, nameOfOnce } from "../books/names.ts";
import { newRefund, type Cause, type Subscription } from "../books/rows.ts";
import { Goods, soldBy } from "../goods.ts";
import { actAt } from "../jobs.ts";
import { announce } from "../receipts/announce.ts";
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
      words: { en: "This is more than is left.", fr: "C'est plus que ce qui reste." },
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
  /** Money that a bank has taken, before Pakshi knew of it. */
  readonly alreadyBack?: { readonly source: string; readonly amount: number };
}

/** Works out what goes back, and fails with the refusal for the site. */
export const planOrRefuse = (request: ReturnRequest, facts: ReadFacts) => {
  const plan = planReturn(request, facts);
  return "refused" in plan ? Effect.fail(refusalOfReturn(plan.refused)) : Effect.succeed(plan);
};

/**
 * Everything that a refund changes, for one batch, before any money moves. Records go, access and
 * subscriptions end, and each part of the money gets a job of its own.
 */
export const carryOut = Effect.fnUntraced(function* (
  facts: ReadFacts,
  plan: ReturnPlan,
  asked: Asked,
) {
  const { sql, payments, note } = yield* Books;
  const { rows, goes } = facts;
  const now = yield* Clock.currentTimeMillis;
  const { emptied, orders } = cancelledBy(facts, plan);
  return together(
    [...rows.payments.values()].map(payments.unchanged),
    yield* writeRefunds(plan.parts, asked),
    yield* Effect.forEach(plan.ends, (id) => {
      const one = rows.subscriptions.get(id);
      return one ? endWithOlder(one, plan) : Effect.succeed(null);
    }),
    yield* Effect.forEach(plan.closes, (id) => cancelSale(facts, id)),
    plan.removes.length > 0 && [
      yield* (yield* Records).delete(plan.removes),
      // Something else was added to it while this was worked out, so it is worked out again.
      yield* sameRecordsGo(goes),
    ],
    [...emptied, ...orders].map(
      (id) =>
        sql`UPDATE payments SET cancelled_at = ${now}, version = version + 1 WHERE id = ${id}`,
    ),
    yield* tellWhatWentBack(plan, asked, emptied),
    yield* Effect.forEach(
      Map.groupBy(plan.parts, ({ payment }) => payment),
      ([payment, parts]) => {
        const minor = totalOf(parts);
        const currency = rows.payments.get(payment)?.currency ?? "GBP";
        const amount = { minor, currency };
        return note({ payment }, { _tag: "going_back", amount, cause: asked.cause });
      },
    ),
    !plan.parts.length &&
      (yield* Effect.forEach(plan.closes, (payment) =>
        note({ payment }, { _tag: "cancelled", cause: asked.cause }),
      )),
  );
});

/** What was bought once goes back: the access that it opened, or the order of the shop. */
const cancelSale = Effect.fnUntraced(function* ({ rows }: ReadFacts, id: string) {
  const payment = rows.payments.get(id);
  const sold = payment ? soldBy(payment) : null;
  if (sold) return yield* (yield* Goods).cancel(sold);
  if (payment?.accountId == null || payment.subscriptionId !== null) return [];
  const access = yield* Access;
  return yield* access.end({ accountId: payment.accountId, kind: "payment", id }, "refunded");
});

/** One event and one email for each payment that the buyer made. */
const tellWhatWentBack = Effect.fnUntraced(function* (
  { parts, removes }: ReturnPlan,
  { alreadyBack, request, cause }: Asked,
  emptied: readonly string[],
) {
  const sources = new Set([
    ...(alreadyBack ? [alreadyBack.source] : []),
    ...parts.map(({ source }) => source),
    ...emptied,
  ]);
  return yield* Effect.forEach(sources, (source, index) => {
    const taken = alreadyBack?.source === source ? alreadyBack.amount : 0;
    return announce(
      "refunded",
      [request, source],
      { payment: source },
      {
        // The records come with the first event of a refund.
        removed: index === 0 ? removes.map((name) => ({ ...name })) : [],
        amount: amountOf(parts, source) + taken,
        disputed: taken > 0 && cause._tag === "dispute",
      },
    );
  });
});

const amountOf = (parts: readonly ReturnPart[], source: string) =>
  parts.reduce((sum, part) => sum + (part.source === source ? part.amount : 0), 0);

/**
 * Payments that no refund says are over: those of nothing, which the site and the buyer hear of too,
 * and those of orders, of which a part of the money can stay.
 */
const cancelledBy = ({ rows }: ReadFacts, { closes }: ReturnPlan) => {
  const open = closes
    .flatMap((id) => rows.payments.get(id) ?? [])
    .filter(({ cancelledAt }) => cancelledAt === null);
  return {
    emptied: open.filter(({ amount }) => amount === 0).map(({ id }) => id),
    orders: open.filter(({ amount, goods }) => amount > 0 && goods !== null).map(({ id }) => id),
  };
};

/** Takes the money out of the books, and makes a job for each card that gets some of it. */
const writeRefunds = Effect.fnUntraced(function* (
  parts: readonly ReturnPart[],
  { request, cause, target, once, asked }: Asked,
) {
  const { sql, payments, refunds } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const sources = yield* payments.find(
    sql`${sql.in("id", [...parts.map(({ source }) => source), ""])}`,
  );
  const changes: Change[] = [];
  const cards = Map.groupBy(parts, ({ source, payment }) => `${source} ${payment}`);
  for (const same of cards.values()) {
    const [first] = same;
    const source = sources.find(({ id }) => id === first?.source);
    if (!first || !source?.paidBy) continue;
    const amount = amountOf(same, source.id);
    const before = yield* refunds.find(sql`attempt_id = ${source.paidBy}`);
    const id = yield* once === null
      ? nameFor("refund", source.paidBy, before.length + changes.length)
      : nameOfOnce(source.paidBy, first.payment, target, once);
    changes.push(
      together(
        sql`UPDATE payments_holdings SET amount = amount - ${amount}
          WHERE payment_id = ${first.payment} AND source = ${source.id}`,
        sql`UPDATE payments SET refunded = refunded + ${amount}, version = version + 1
          WHERE id = ${source.id}`,
        refunds.insert(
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
            once,
            asked,
            lookAt: now,
            createdAt: now,
          }),
        ),
        yield* actAt("refund", id),
      ),
    );
  }
  return changes;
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
  return together(
    yield* endNow(one, "refunded", plan.removes),
    yield* Effect.forEach(over, (old) =>
      Effect.all([closeNextPayment(old), endAccess(old, "refunded")]).pipe(
        Effect.map((ends) =>
          together(
            subscriptions.change(old, { state: "replaced", endedAt: now, nextAt: null }),
            ends,
          ),
        ),
      ),
    ),
  );
});

/** `AfterDeleting` writes down what went, and this compares it with what the plan counted. */
const sameRecordsGo = Effect.fnUntraced(function* (goes: readonly RecordName[]) {
  const { sql, changedIf } = yield* Books;
  const names = JSON.stringify(goes.map(({ collection, id }) => `${collection} ${id}`));
  return changedIf(sql`SELECT 1 FROM payments_gone WHERE collection || ' ' || id NOT IN
    (SELECT value FROM json_each(${names}))`);
});
