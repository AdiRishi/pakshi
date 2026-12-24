import type { QuoteSource, RefundBalance, Sale } from "@pakshi/payment-service";
import type { Database, Problem } from "@pakshi/runtime";
import type { PaymentDetail, PaymentList, RefundInput, Unanswered } from "@repo/payments-contract";
import { and, asc, count, desc, eq, isNotNull, lte, or, sql, type SQL } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { isSilent, silence, type Checkout } from "./checkouts.js";
import { modulesFor, resourcesIn } from "./delivery.js";
import type { Refund } from "./refunds.js";
import { checkouts, deliveries, refunds } from "./tables.js";

export interface Row {
  readonly checkout: Checkout;
  readonly delivered: boolean;
  readonly refunds: readonly Refund[];
  readonly attempts: PaymentDetail["balance"]["attempts"];
  /** Refunds and disputes that the provider has not settled. */
  readonly unsettled: readonly Exclude<Unanswered, { kind: "payment" }>[];
}

const settled = ({ settledBy: by, settledAt: at }: Pick<Checkout, "settledBy" | "settledAt">) =>
  by === null || at === null ? null : { by, at };

function balance({ attempts, checkout: { terms } }: Row): RefundBalance {
  let refunded = 0;
  let pending = 0;
  let applying = false;
  let disputed = false;
  let full = false;
  let overturned = false;
  for (const attempt of attempts) {
    if (attempt.status === "pending") {
      pending += attempt.amount;
      disputed ||= attempt.kind === "dispute";
    }
    if (attempt.status === "succeeded") {
      refunded = Math.min(refunded + attempt.amount, terms.quote.amount);
      applying ||= !attempt.applied;
      // A zero-due sale is reversed only once there is a successful local refund.
      full = refunded === terms.quote.amount;
    }
    overturned ||= attempt.kind === "dispute" && attempt.status === "failed" && attempt.applied;
  }
  const returns = attempts.filter(({ kind }) => kind === "refund");
  const failed = returns.at(-1)?.status === "failed";
  const unconfirmed =
    !full && returns.some((item) => item.status === "failed" && !item.refundId && !item.settled);
  overturned &&= !full;
  return { refunded, pending, applying, disputed, overturned, full, failed, unconfirmed };
}

function history(row: Row) {
  const { checkoutId, status } = row.checkout;
  const totals = balance(row);
  const open = status === "paid" && !totals.pending && !totals.applying && !totals.full;
  // Staff reviewing the same balance share a key, including across tabs or a lost reply.
  const nextKey = open ? `staff:${checkoutId}:${row.attempts.length}` : null;
  return { ...totals, nextKey, attempts: row.attempts };
}

function deliveryOf({ checkout, delivered }: Row): Sale["delivery"] {
  if (checkout.failedJob) return "failed";
  return delivered ? "done" : "pending";
}

const accountOf = ({ checkout: { provider, merchant, terms } }: Row) =>
  terms.quote.amount > 0 ? { provider, merchant } : null;

function describe(row: Row) {
  const { checkoutId, createdAt, terms, status } = row.checkout;
  const { lines, contact, amount, currency } = terms.quote;
  const [{ title }, ...others] = lines;
  const delivery = status === "paid" ? deliveryOf(row) : null;
  return {
    checkoutId,
    createdAt,
    title,
    others: others.length,
    contact,
    amount,
    currency,
    status,
    delivery,
  };
}

const has = (condition: SQL) => sql`EXISTS (SELECT 1 FROM payments_refunds r
  WHERE r.checkout_id = ${checkouts.checkoutId} AND ${condition})`;

const undelivered = and(
  eq(checkouts.status, "paid"),
  eq(checkouts.outstanding, true),
  sql`NOT EXISTS (SELECT 1 FROM payments_deliveries d
    WHERE d.checkout_id = ${checkouts.checkoutId})`,
);

function filter(status: NonNullable<PaymentList["status"]>) {
  switch (status) {
    case "undelivered":
      return undelivered;
    case "pending":
    case "paid":
    case "expired":
    case "rejected":
      return eq(checkouts.status, status);
    case "refunding":
      return or(has(sql`r.status = 'pending'`), sql`refund_change != applied_change`);
    case "refunded":
      return has(sql`r.status = 'succeeded'`);
    case "failed":
      return sql`(SELECT r.status FROM payments_refunds r
        WHERE r.checkout_id = ${checkouts.checkoutId} AND r.kind = 'refund'
        ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1) = 'failed'`;
  }
}

const contains = (value: SQL, text: string) => sql`instr(lower(${value}), lower(${text}))`;

export function openStaff({ db, run }: Database["Service"]) {
  const attemptsOf = (checkoutIds: readonly string[]) =>
    run(
      db
        .select()
        .from(refunds)
        .where(
          sql`${refunds.checkoutId} IN (SELECT value FROM json_each(${JSON.stringify(checkoutIds)}))`,
        )
        .orderBy(refunds.createdAt, sql`rowid`),
    );

  const rows = Effect.fnUntraced(function* (where: SQL | undefined, limit: number) {
    const found = yield* run(
      db
        .select({ checkout: checkouts, deliveredAt: deliveries.deliveredAt })
        .from(checkouts)
        .leftJoin(deliveries, eq(deliveries.checkoutId, checkouts.checkoutId))
        .where(where)
        .orderBy(desc(checkouts.createdAt), desc(checkouts.checkoutId))
        .limit(limit),
    );
    const all = found.length
      ? yield* attemptsOf(found.map(({ checkout }) => checkout.checkoutId))
      : [];
    return found.map(({ checkout, deliveredAt }): Row => {
      const mine = all.filter(({ checkoutId }) => checkoutId === checkout.checkoutId);
      return {
        checkout,
        delivered: deliveredAt !== null,
        refunds: mine,
        attempts: mine.map(({ kind, createdAt, refundId, status, amount, countedIn, ...item }) => ({
          kind,
          createdAt,
          refundId: amount > 0 ? refundId : null,
          status,
          amount,
          applied: countedIn !== null && countedIn <= checkout.appliedChange,
          settled: settled(item),
        })),
        unsettled: mine
          .filter(({ status }) => status === "pending")
          .map(({ kind, reference, amount }) => ({ kind, reference, amount })),
      };
    });
  });

  const find = Effect.fnUntraced(function* (checkoutId: string) {
    const [row] = yield* rows(eq(checkouts.checkoutId, checkoutId), 1);
    return row ?? null;
  });

  const page = Effect.fnUntraced(function* (
    { q, status, cursor, limit = 25 }: PaymentList,
    where?: SQL,
  ) {
    const search = q?.trim();
    const found = yield* rows(
      and(
        where,
        search
          ? or(
              contains(sql`${checkouts.checkoutId}`, search),
              contains(sql`${checkouts.paymentId}`, search),
              contains(sql`json_extract(terms, '$.quote.lines[0].title')`, search),
              contains(sql`json_extract(terms, '$.quote.contact.name')`, search),
              contains(sql`json_extract(terms, '$.quote.contact.email')`, search),
              contains(sql`json_extract(terms, '$.customerId')`, search),
              contains(sql`json_extract(terms, '$.quote.recipientId')`, search),
              has(contains(sql`r.refund_id`, search)),
            )
          : undefined,
        status && filter(status),
        cursor
          ? sql`(${checkouts.createdAt}, ${checkouts.checkoutId}) < (
              SELECT created_at, checkout_id FROM payments_checkouts WHERE checkout_id = ${cursor})`
          : undefined,
      ),
      limit + 1,
    );
    const items = found.slice(0, limit);
    const last = items.at(-1)?.checkout.checkoutId ?? null;
    return { items, nextCursor: found.length > limit ? last : null };
  });
  const list = (query: PaymentList) =>
    Effect.map(page(query), ({ items, nextCursor }) => ({
      items: items.map((row) => ({ ...describe(row), balance: balance(row) })),
      nextCursor,
    }));
  /** Only the checkouts that somebody paid. */
  const paid = (query: PaymentList) => page(query, eq(checkouts.status, "paid"));

  const get = Effect.fnUntraced(function* (
    checkoutId: string,
    source: (module: string) => QuoteSource | null,
  ) {
    const row = yield* find(checkoutId);
    if (!row) return null;
    const { buyer, paidAt, paymentId, terms } = row.checkout;
    const { quote } = terms;
    const silent = isSilent(row.checkout, yield* Clock.currentTimeMillis);
    const waiting: readonly Unanswered[] =
      row.checkout.status === "pending" ? [{ kind: "payment" }] : row.unsettled;
    const from = terms.source === null ? null : source(terms.source);
    const sale = from && (yield* from.review({ buyer, quoteId: quote.id }));
    return {
      ...describe(row),
      paidAt,
      paymentId: quote.amount > 0 ? paymentId : null,
      account: accountOf(row),
      recipientId: quote.recipientId,
      giftCard: sale?.state === "released" ? 0 : quote.giftCard,
      giftReturned: sale?.giftReturned ?? 0,
      tax: quote.tax,
      taxMode: quote.taxMode,
      hasGoods: quote.delivery !== null,
      hasAccess: resourcesIn(quote).length > 0,
      needs: modulesFor(terms),
      settled: settled(row.checkout),
      unanswered: silent ? waiting : [],
      balance: history(row),
    };
  });

  const sales = Effect.fnUntraced(function* (checkoutIds: readonly string[]) {
    const found = yield* rows(
      and(
        eq(checkouts.status, "paid"),
        sql`${checkouts.checkoutId} IN (SELECT value FROM json_each(${JSON.stringify(checkoutIds)}))`,
      ),
      checkoutIds.length,
    );
    return new Map(
      found.map((row) => [
        row.checkout.checkoutId,
        {
          account: accountOf(row),
          balance: history(row),
          delivery: deliveryOf(row),
          needs: modulesFor(row.checkout.terms),
        },
      ]),
    );
  });

  /** Whether staff are looking at the latest refunds. Returns the problem, if there is one. */
  const reviewRefund = Effect.fnUntraced(function* ({ checkoutId, idempotencyKey }: RefundInput) {
    const row = yield* find(checkoutId);
    if (row?.checkout.status !== "paid") return "unpaid" as const;
    const made = yield* attemptsOf([checkoutId]);
    if (made.some((refund) => refund.idempotencyKey === idempotencyKey)) return null;
    const { full, nextKey } = history(row);
    if (full) return "excess" as const;
    return nextKey === idempotencyKey ? null : ("conflict" as const);
  });

  /** The payments that staff can settle by hand. One notice opens the oldest of them. */
  const health = Effect.gen(function* (): Effect.fn.Return<readonly Problem[], Error> {
    const now = yield* Clock.currentTimeMillis;
    const [oldest] = yield* run(
      db
        .select({ checkoutId: checkouts.checkoutId, count: sql<number>`count(*) OVER ()` })
        .from(checkouts)
        .where(
          and(
            lte(checkouts.unansweredSince, now - silence),
            or(eq(checkouts.status, "pending"), has(sql`r.status = 'pending'`)),
          ),
        )
        .orderBy(asc(checkouts.unansweredSince))
        .limit(1),
    );
    const [failed] = yield* run(
      db
        .select({ count: count() })
        .from(checkouts)
        .where(and(undelivered, isNotNull(checkouts.failedJob))),
    );
    const problems: Problem[] = [];
    if (failed?.count)
      problems.push({
        for: "staff",
        message: {
          en: `Paid sales that could not be delivered: ${failed.count}. Open them and try again.`,
          fr: `Ventes payées qui n'ont pas pu être fournies : ${failed.count}. Ouvrez-les et réessayez.`,
        },
        open: "/payments?status=undelivered",
      });
    if (oldest) {
      const { checkoutId, count: waiting } = oldest;
      problems.push({
        for: "staff",
        message: {
          en: `The provider has not answered for a day about these payments: ${waiting}. Open the oldest and record what the provider's dashboard shows.`,
          fr: `Paiements sans réponse du prestataire depuis un jour : ${waiting}. Ouvrez le plus ancien et indiquez ce qu'affiche le tableau de bord du prestataire.`,
        },
        open: `/payments/${checkoutId}`,
      });
    }
    return problems;
  });

  return { list, paid, get, sales, reviewRefund, health };
}
