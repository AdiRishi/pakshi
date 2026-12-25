import { wireMoney } from "@repo/definition";
import { Database, Refusal, type FindAttention } from "@repo/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { Books } from "../books/books.ts";
import { recordFor, type Payment, type Subscription } from "../books/rows.ts";
import type { PaymentLine, StaffInput, SubscriptionLine } from "../contract/staff.ts";
import { isTestAccount } from "../provider-tools/index.ts";
import { statusOf } from "../reading/present.ts";
import { totalOf } from "../rules/money.ts";

const pageSize = 50;

/** Writes payments as lines, with what the accounts that got the money say about them. */
const paymentLines = Effect.fnUntraced(function* (payments: readonly Payment[]) {
  const { sql, attempts: all } = yield* Books;
  const paidBy = payments.flatMap((payment) => payment.paidBy ?? []);
  const attempts = yield* all.find(sql`${sql.in("id", [...paidBy, ""])}`);
  const tests = new Set(
    attempts.filter(({ account }) => isTestAccount(account)).map(({ id }) => id),
  );
  return payments.map((payment) => paymentLine(payment, tests.has(payment.paidBy ?? "")));
});

const paymentLine = (payment: Payment, isTest: boolean): PaymentLine => ({
  id: payment.id,
  title: payment.title,
  amount: wireMoney(payment.amount, payment.currency),
  refunded: payment.refunded > 0 ? wireMoney(payment.refunded, payment.currency) : null,
  status: statusOf(payment),
  buyer: { name: payment.buyerName, email: payment.buyerEmail },
  createdAt: payment.createdAt,
  paidAt: payment.paidAt,
  subscription: payment.subscriptionId,
  isTest,
});

const stateOf = ({
  state,
  renews,
  failedAt,
  replacedBy,
}: Subscription): SubscriptionLine["state"] => {
  if (state === "ended" || state === "replaced") return "over";
  if (state === "waiting") return "waiting";
  if (!renews || replacedBy !== null) return "cancelled";
  return failedAt === null ? "active" : "failing";
};
const subscriptionLine = (one: Subscription): SubscriptionLine => ({
  id: one.id,
  title: one.title,
  amount: wireMoney(one.price, one.currency),
  every: one.every,
  state: stateOf(one),
  buyer: { name: one.buyerName, email: one.buyerEmail },
  paidUntil: one.paidUntil,
  isTest: one.account !== null && isTestAccount(one.account),
});

/** The rows after the last one of the page before, which the cursor names. */
const pageOf = <Row extends { readonly createdAt: number; readonly id: string }>(
  rows: readonly Row[],
) => {
  const items = rows.slice(0, pageSize);
  const last = items.at(-1);
  const nextCursor = rows.length > pageSize && last ? `${last.createdAt} ${last.id}` : null;
  return { items, nextCursor };
};

type Sql = Pick<Books["Service"], "sql">;

const matching = ({ sql }: Sql, { search, cursor }: { search: string; cursor: string | null }) => {
  const words = search.trim();
  const [time = "", id = ""] = cursor?.split(" ") ?? [];
  // `instr` has no signs with a meaning of their own, as LIKE has.
  const isIn = (column: string) =>
    sql`instr(lower(coalesce(${sql.literal(column)}, '')), ${words.toLowerCase()}) > 0`;
  return sql`(${words} = '' OR id = ${words} OR ${isIn("title")} OR ${isIn("buyer_name")}
      OR ${isIn("buyer_email")})
    AND (${cursor} IS NULL OR created_at < ${Number(time)}
      OR (created_at = ${Number(time)} AND id < ${id}))`;
};

/** How `statusOf` reads in SQL. */
const hasStatus = ({ sql }: Sql, status: PaymentLine["status"]): Statement<object> => {
  const isBack = sql`((amount > 0 AND refunded >= amount)
    OR (amount = 0 AND cancelled_at IS NOT NULL))`;
  switch (status) {
    case "paid":
      return sql`state = 'paid' AND NOT coalesce(${isBack}, 0)`;
    case "refunded":
      return sql`state = 'paid' AND ${isBack}`;
    case "processing":
      return sql`state = 'processing'`;
    case "failed":
      return sql`(state = 'closed' OR (state IN ('open', 'waiting') AND failed_at IS NOT NULL))`;
    case "unpaid":
      return sql`state IN ('open', 'waiting') AND failed_at IS NULL`;
  }
};

export const searchPayments = Effect.fnUntraced(function* (input: StaffInput<"money.payments">) {
  const books = yield* Books;
  const { sql, payments } = books;
  const { status, from, until } = input;
  const rows = yield* payments.newest(
    sql`${matching(books, input)}
      AND ${status === null ? sql`1` : hasStatus(books, status)}
      AND coalesce(paid_at, created_at) >= ${from ?? 0}
      AND coalesce(paid_at, created_at) < ${until ?? Number.MAX_SAFE_INTEGER}`,
    pageSize + 1,
  );
  const { items, nextCursor } = pageOf(rows);
  return { items: yield* paymentLines(items), nextCursor };
});

export const searchSubscriptions = Effect.fnUntraced(function* (
  input: StaffInput<"money.subscriptions">,
) {
  const books = yield* Books;
  const { sql, subscriptions } = books;
  const states = {
    waiting: sql`state = 'waiting'`,
    active: sql`state = 'active' AND renews = 1 AND replaced_by IS NULL AND failed_at IS NULL`,
    failing: sql`state = 'active' AND renews = 1 AND replaced_by IS NULL
      AND failed_at IS NOT NULL`,
    cancelled: sql`state = 'active' AND (renews = 0 OR replaced_by IS NOT NULL)`,
    over: sql`state IN ('ended', 'replaced')`,
  } satisfies { readonly [State in SubscriptionLine["state"]]: Statement<object> };
  const rows = yield* subscriptions.newest(
    sql`${matching(books, input)} AND ${input.state === null ? sql`1` : states[input.state]}`,
    pageSize + 1,
  );
  const { items, nextCursor } = pageOf(rows);
  return { items: items.map(subscriptionLine), nextCursor };
});

const storyOf = ({ sql }: Sql, about: Statement<object>) =>
  sql<{ at: number; words: string }>`SELECT at, words FROM payments_story WHERE ${about}
    ORDER BY number`;

const missing = () => new Refusal({ code: "not_found", message: "There is nothing with this ID." });

export const showPayment = Effect.fnUntraced(function* ({ id }: StaffInput<"money.payment">) {
  const books = yield* Books;
  const { sql } = books;
  const payment = yield* books.payments.one(id);
  if (!payment) return yield* missing();
  const { currency, credit, creates, metadata, paidBy } = payment;
  const left = (yield* books.holdings([id])).get(id) ?? [];
  const attempt = yield* books.attempts.one(paidBy);
  const refunds = yield* books.refunds.find(sql`source = ${id} OR payment_id = ${id}`);
  return {
    ...paymentLine(payment, attempt !== null && isTestAccount(attempt.account)),
    left: wireMoney(totalOf(left), currency),
    credit: wireMoney(credit, currency),
    creates,
    for: recordFor(payment),
    metadata,
    provider: attempt?.provider ?? null,
    reference: attempt?.reference ?? null,
    refunds: refunds.map((one) => ({
      id: one.id,
      amount: wireMoney(one.amount, one.currency),
      state: one.state,
      kind: one.kind,
      why: one.why,
      reason: one.reason,
      at: one.createdAt,
    })),
    story: yield* storyOf(books, sql`payment_id = ${id}`),
  };
});

export const showSubscription = Effect.fnUntraced(function* ({
  id,
}: StaffInput<"money.subscription">) {
  const books = yield* Books;
  const { sql } = books;
  const one = yield* books.subscriptions.one(id);
  if (!one) return yield* missing();
  const payments = yield* books.payments.find(sql`subscription_id = ${id}`);
  return {
    ...subscriptionLine(one),
    card: one.method?.label ?? null,
    payments: yield* paymentLines(payments),
    story: yield* storyOf(books, sql`subscription_id = ${id}`),
  };
});

/** For Studio's first page. */
export const findAttention: FindAttention<Database> = Effect.gen(function* () {
  const { sql } = yield* Database;
  const rows = yield* sql<{
    title: string | null;
    words: string;
    at: number;
    payment_id: string | null;
    subscription_id: string | null;
  }>`SELECT coalesce(p.title, s.title) AS title, a.words, a.at, a.payment_id, a.subscription_id
    FROM payments_attention a LEFT JOIN payments p ON p.id = a.payment_id
      LEFT JOIN payments_subscriptions s ON s.id = a.subscription_id
    WHERE a.solved_at IS NULL ORDER BY a.at DESC LIMIT 10`;
  return rows.map((row) => ({
    area: "money",
    section: "problem",
    title: row.title ?? { en: "Payments", fr: "Paiements" },
    detail: { en: row.words, fr: row.words },
    count: null,
    at: row.at,
    by: null,
    opens:
      row.payment_id !== null
        ? { place: "payment", id: row.payment_id }
        : row.subscription_id !== null
          ? { place: "subscription", id: row.subscription_id }
          : null,
  }));
});

export const listAttention = Effect.gen(function* () {
  const { sql } = yield* Books;
  return yield* sql<{
    about: string;
    payment: string | null;
    subscription: string | null;
    words: string;
    at: number;
  }>`SELECT about, payment_id AS payment, subscription_id AS subscription, words, at
    FROM payments_attention WHERE solved_at IS NULL ORDER BY at`;
});
