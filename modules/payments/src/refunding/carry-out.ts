import { Access } from "@repo/access";
import { Records, type RecordName } from "@repo/data";
import { Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import type { About, Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import type { Subscription } from "../books/rows.ts";
import { actAt } from "../jobs.ts";
import { moneyText } from "../money-text.ts";
import { endNow } from "../renewing/over.ts";
import { reasonFor } from "../renewing/saving.ts";
import { closeNextPayment } from "../renewing/stop.ts";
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
  return new Refusal({ code: "invalid", message, fix });
};

/** Who asked, and what for. */
export interface Asked {
  /** The same for all parts of one decision. */
  readonly request: string;
  readonly why: string;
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
  books: Books,
  facts: ReadFacts,
  plan: ReturnPlan,
  asked: Asked,
) {
  const { sql, now, unchanged, note } = books;
  const access = yield* Access;
  const records = yield* Records;
  const { rows, goes } = facts;
  const statements: Statement<object>[] = [
    ...[...rows.payments.values()].map((payment) => unchanged("payments", payment)),
    ...(yield* writeRefunds(books, plan.parts, asked)),
  ];

  for (const id of plan.ends) {
    const one = rows.subscriptions.get(id);
    if (one) statements.push(...(yield* endWithOlder(books, one, plan)));
  }
  for (const id of plan.closes) {
    const payment = rows.payments.get(id);
    if (payment?.accountId == null || payment.subscriptionId !== null) continue;
    const reason = { accountId: payment.accountId, kind: "payment", id } as const;
    statements.push(...(yield* access.end(reason, "refunded")));
  }
  if (plan.removes.length)
    statements.push(
      ...(yield* records.delete(plan.removes)),
      // Something else was added to it while this was worked out, so it is worked out again.
      sameRecordsGo(books, goes),
    );

  for (const id of emptied(facts, plan))
    statements.push(
      sql`UPDATE payments SET cancelled_at = ${now}, version = version + 1 WHERE id = ${id}`,
    );
  const { alreadyBack } = asked;
  const sources = [
    ...new Set([
      ...(alreadyBack ? [alreadyBack.source] : []),
      ...plan.parts.map(({ source }) => source),
      ...emptied(facts, plan),
    ]),
  ];
  const news = yield* Effect.forEach(sources, (source, index) =>
    Effect.gen(function* () {
      const id = yield* nameFor("news", asked.request, source);
      const about: About = { payment: source };
      return [
        books.news(id, "refunded", about, {
          // The records come with the first event of a refund.
          removed: index === 0 ? plan.removes.map((name) => ({ ...name })) : [],
          amount:
            amountOf(plan.parts, source) +
            (alreadyBack?.source === source ? alreadyBack.amount : 0),
        }),
        yield* actAt("news", id),
      ];
    }),
  );
  statements.push(...news.flat());
  for (const { payment } of new Map(plan.parts.map((part) => [part.payment, part])).values())
    statements.push(note({ payment }, describe(facts, plan.parts, payment, asked.why)));
  if (!plan.parts.length)
    for (const id of plan.closes)
      statements.push(note({ payment: id }, `It was cancelled. ${asked.why}`));
  return statements;
});

const amountOf = (parts: readonly ReturnPart[], source: string) =>
  parts.reduce((sum, part) => sum + (part.source === source ? part.amount : 0), 0);

/** Payments of nothing that are cancelled now, which the site hears of too. */
const emptied = ({ rows }: ReadFacts, { closes }: ReturnPlan) =>
  closes.filter((id) => {
    const payment = rows.payments.get(id);
    return payment !== undefined && payment.amount === 0 && payment.cancelledAt === null;
  });

const describe = (
  { rows }: ReadFacts,
  parts: readonly ReturnPart[],
  payment: string,
  why: string,
) => {
  const minor = parts.reduce((sum, part) => sum + (part.payment === payment ? part.amount : 0), 0);
  const currency = rows.payments.get(payment)?.currency ?? "GBP";
  return `${moneyText({ minor, currency }, "en")} goes back. ${why}`;
};

/** Takes the money out of the books, and makes a job for each card that gets some of it. */
const writeRefunds = Effect.fnUntraced(function* (
  books: Books,
  parts: readonly ReturnPart[],
  { request, why, target, once, asked }: Asked,
) {
  const { sql, now, insert, payments } = books;
  const sources = yield* payments(sql`${sql.in("id", [...parts.map(({ source }) => source), ""])}`);
  const statements: Statement<object>[] = [];
  const cards = Map.groupBy(parts, ({ source, payment }) => `${source} ${payment}`);
  let number = 0;
  for (const same of cards.values()) {
    const [first] = same;
    const source = sources.find(({ id }) => id === first?.source);
    if (!first || !source?.paidBy) continue;
    const amount = amountOf(same, source.id);
    const [before] = yield* sql<{ count: number }>`SELECT count(*) AS count
      FROM payments_refunds WHERE attempt_id = ${source.paidBy}`;
    const name = yield* nameFor("refund", source.paidBy, (before?.count ?? 0) + number);
    number += 1;
    statements.push(
      sql`UPDATE payments_holdings SET amount = amount - ${amount}
        WHERE payment_id = ${first.payment} AND source = ${source.id}`,
      sql`UPDATE payments SET refunded = refunded + ${amount}, version = version + 1
        WHERE id = ${source.id}`,
      insert("payments_refunds", {
        id: name,
        request,
        paymentId: first.payment,
        source: source.id,
        attemptId: source.paidBy,
        amount,
        currency: source.currency,
        kind: "asked",
        why,
        target,
        once,
        asked,
        state: "asked",
        name,
        tries: 0,
        reason: null,
        lookAt: now,
        createdAt: now,
        doneAt: null,
      }),
      yield* actAt("refund", name),
    );
  }
  return statements;
});

/**
 * Ends a subscription because its money went back. If it waits for older ones, those whose money
 * went back end too, and the others keep their time.
 */
const endWithOlder = Effect.fnUntraced(function* (
  books: Books,
  one: Subscription,
  plan: ReturnPlan,
) {
  const statements = [...(yield* endNow(books, one, "refunded", plan.removes))];
  const olds = yield* books.subscriptions(books.sql`replaced_by = ${one.id} AND state = 'active'`);
  const access = yield* Access;
  for (const old of olds) {
    const isReturned = plan.parts.some(({ payment }) => payment === old.lastPayment);
    const isRemoved = plan.removes.some(({ id }) => id === old.recordId);
    if (!isReturned && !isRemoved) continue;
    statements.push(
      books.unchanged("payments_subscriptions", old),
      books.update("payments_subscriptions", old.id, {
        state: "replaced",
        endedAt: books.now,
        nextAt: null,
      }),
      ...(yield* closeNextPayment(books, old)),
      ...(old.accountId !== null && old.opens
        ? yield* access.end(reasonFor(old.accountId, old.id), "refunded")
        : []),
    );
  }
  return statements;
});

/** `AfterDeleting` writes down what went, and this compares it with what the plan counted. */
const sameRecordsGo = ({ sql, changedIf }: Books, goes: readonly RecordName[]) => {
  const names = JSON.stringify(goes.map(({ collection, id }) => `${collection} ${id}`));
  return changedIf(sql`SELECT 1 FROM payments_gone WHERE collection || ' ' || id NOT IN
    (SELECT value FROM json_each(${names}))`);
};
