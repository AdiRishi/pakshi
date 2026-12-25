import type { Json } from "@repo/definition";
import { Call, Database, RuleBroken } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";
import * as String from "effect/String";

import { payableStates, watchedStates } from "../rules/attempts.ts";
import {
  Attempt,
  Payment,
  Refund,
  rowsOf,
  Subscription,
  type Attempt as AttemptRow,
  type Payment as PaymentRow,
  type Refund as RefundRow,
  type Subscription as SubscriptionRow,
} from "./rows.ts";

export interface Tables {
  readonly payments: PaymentRow;
  readonly payments_subscriptions: SubscriptionRow;
  readonly payments_attempts: AttemptRow;
  readonly payments_refunds: RefundRow;
}
type ValueOf<Row> = Row extends Row ? Row[keyof Row] : never;
type Value = ValueOf<Tables[keyof Tables]>;
type Bound = string | number | null;

/** Everything that isn't a text, a number or a yes or no is JSON in the database. */
function toColumn(value: Value): Bound {
  if (value === null || Predicate.isString(value) || Predicate.isNumber(value)) return value;
  return Predicate.isBoolean(value) ? Number(value) : JSON.stringify(value);
}
const columnsOf = (values: Partial<Tables[keyof Tables]>) =>
  Object.entries(values).map(
    ([name, value]: [string, Value]) => [String.camelToSnake(name), toColumn(value)] as const,
  );

const readPayments = rowsOf(Payment);
const readSubscriptions = rowsOf(Subscription);
const readAttempts = rowsOf(Attempt);
const readRefunds = rowsOf(Refund);

/** The rule that stops a batch when something changed after it was read. */
const changed = "payments.changed";

/** Decides and saves again if somebody was faster. */
export const again = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.retry(work, {
    times: 8,
    while: (error) =>
      Schema.is(RuleBroken)(error) &&
      (error.rule === changed || (error.kind === "unique" && error.rule.startsWith("payments"))),
  });

/** What a sentence for staff is about. */
export interface About {
  readonly payment?: string | null;
  readonly subscription?: string | null;
}

/** Reads and writes the rows of this module. The writes are statements for one batch. */
export const Books = Effect.gen(function* () {
  const { sql, batch: save, guard } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const { timeZone } = (yield* Call).release.definition;

  const insert = <Table extends keyof Tables>(table: Table, row: Tables[Table]) => {
    const columns = columnsOf(row);
    return sql.unsafe<object>(
      `INSERT INTO ${table} (${columns.map(([name]) => name).join(", ")})
        VALUES (${columns.map(() => "?").join(", ")})`,
      columns.map(([, value]) => value),
    );
  };
  const update = <Table extends keyof Tables>(
    table: Table,
    id: string,
    changes: Partial<Tables[Table]>,
  ) => {
    const columns = columnsOf(changes);
    const hasVersion = table === "payments" || table === "payments_subscriptions";
    const set = columns.map(([name]) => `${name} = ?`);
    return sql.unsafe<object>(
      `UPDATE ${table} SET ${[...set, ...(hasVersion ? ["version = version + 1"] : [])].join(", ")}
        WHERE id = ?`,
      [...columns.map(([, value]) => value), id],
    );
  };

  const isAsRead = new WeakSet<Statement<object>>();
  const mustBeAsRead = (different: Statement<object>) => {
    const check = guard(changed, different);
    isAsRead.add(check);
    return check;
  };
  /**
   * Saves everything or nothing. What must be as it was read is checked first, before a statement
   * of the same batch changes it.
   */
  const batch = (statements: readonly Statement<object>[]) =>
    save([
      ...statements.filter((statement) => isAsRead.has(statement)),
      ...statements.filter((statement) => !isAsRead.has(statement)),
    ]);
  /** Stops the batch if this row isn't as it was read, and then everything is decided again. */
  const unchanged = (
    table: "payments" | "payments_subscriptions",
    { id, version }: { readonly id: string; readonly version: number },
  ) =>
    mustBeAsRead(
      sql.unsafe<object>(
        `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM ${table} WHERE id = ? AND version = ?)`,
        [id, version],
      ),
    );
  /** Stops the batch if this finds something, so that everything is decided again. */
  const changedIf = (found: Statement<object>) => guard(changed, found);
  const attemptUnchanged = ({ id, state, looks }: AttemptRow) =>
    mustBeAsRead(
      sql`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM payments_attempts
        WHERE id = ${id} AND state = ${state} AND looks = ${looks})`,
    );
  const refundUnchanged = ({ id, state, tries }: RefundRow) =>
    mustBeAsRead(
      sql`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM payments_refunds
        WHERE id = ${id} AND state = ${state} AND tries = ${tries})`,
    );

  /** Adds a sentence to the story that staff read. */
  const note = ({ payment = null, subscription = null }: About, words: string) =>
    sql`INSERT INTO payments_story (payment_id, subscription_id, at, words)
      VALUES (${payment}, ${subscription}, ${now}, ${words})`;
  /** Puts something in front of staff until it is solved. */
  const alertStaff = (
    about: string,
    { payment = null, subscription = null }: About,
    words: string,
  ) =>
    sql`INSERT INTO payments_attention (about, payment_id, subscription_id, words, at, solved_at)
      VALUES (${about}, ${payment}, ${subscription}, ${words}, ${now}, NULL)
      ON CONFLICT (about) DO UPDATE SET words = excluded.words, solved_at = NULL,
        at = CASE WHEN solved_at IS NULL THEN at ELSE excluded.at END`;
  const solved = (about: string) =>
    sql`UPDATE payments_attention SET solved_at = ${now} WHERE about = ${about}
      AND solved_at IS NULL`;

  const payments = (where: Statement<object>) =>
    Effect.flatMap(
      sql<object>`SELECT * FROM payments WHERE ${where} ORDER BY created_at, rowid`,
      readPayments,
    );
  const subscriptions = (where: Statement<object>) =>
    Effect.flatMap(
      sql<object>`SELECT * FROM payments_subscriptions WHERE ${where} ORDER BY created_at, rowid`,
      readSubscriptions,
    );
  const attempts = (where: Statement<object>) =>
    Effect.flatMap(
      sql<object>`SELECT * FROM payments_attempts WHERE ${where} ORDER BY created_at, number, id`,
      readAttempts,
    );
  const refunds = (where: Statement<object>) =>
    Effect.flatMap(
      sql<object>`SELECT * FROM payments_refunds WHERE ${where} ORDER BY created_at, rowid`,
      readRefunds,
    );
  /** For lists that staff page through. */
  const newestPayments = (where: Statement<object>, limit: number) =>
    Effect.flatMap(
      sql<object>`SELECT * FROM payments WHERE ${where} ORDER BY created_at DESC, id DESC
        LIMIT ${limit}`,
      readPayments,
    );
  const newestSubscriptions = (where: Statement<object>, limit: number) =>
    Effect.flatMap(
      sql<object>`SELECT * FROM payments_subscriptions WHERE ${where}
        ORDER BY created_at DESC, id DESC LIMIT ${limit}`,
      readSubscriptions,
    );
  const first = <Row, E, R>(rows: Effect.Effect<readonly Row[], E, R>) =>
    Effect.map(rows, ([row]) => row ?? null);

  return {
    sql,
    batch,
    now,
    timeZone,
    /** For attempts, as `canBePaid` and `isWatched` say it. */
    payable: sql`${sql.in("state", payableStates)}`,
    watched: sql`${sql.in("state", watchedStates)}`,
    insert,
    update,
    unchanged,
    changedIf,
    attemptUnchanged,
    refundUnchanged,
    note,
    alertStaff,
    solved,
    payments,
    subscriptions,
    attempts,
    refunds,
    newestPayments,
    newestSubscriptions,
    payment: (id: string) => first(payments(sql`id = ${id}`)),
    subscription: (id: string) => first(subscriptions(sql`id = ${id}`)),
    attempt: (id: string) => first(attempts(sql`id = ${id}`)),
    refund: (id: string) => first(refunds(sql`id = ${id}`)),
    /** Says that the site or the buyer has something to hear. The caller saves the job for it. */
    news: (id: string, what: News["what"], about: About, details: Json) =>
      sql`INSERT INTO payments_news (id, what, payment_id, subscription_id, details, created_at)
        VALUES (${id}, ${what}, ${about.payment ?? null}, ${about.subscription ?? null},
          ${JSON.stringify(details)}, ${now}) ON CONFLICT DO NOTHING`,
    /** What a payment has, the newest money first. */
    holdings: Effect.fnUntraced(function* (ids: readonly string[]) {
      const rows = yield* sql<{ payment_id: string; source: string; amount: number }>`
        SELECT h.payment_id, h.source, h.amount FROM payments_holdings h
        LEFT JOIN payments s ON s.id = h.source
        WHERE ${sql.in("h.payment_id", [...ids, ""])} AND h.amount > 0
        ORDER BY s.paid_at DESC, h.source`;
      return Map.groupBy(rows, (row) => row.payment_id);
    }),
  };
});
export type Books = Effect.Success<typeof Books>;

export const newsKinds = [
  /** Money arrived, or a sale for nothing was saved. */
  "paid",
  /** They took a plan that starts when an older one ends. */
  "starts_later",
  "refunded",
  "payment_failed",
  /** The buyer has to pay this one through a link. */
  "to_pay",
  "cancelled",
  "ended",
  /** The money came for something that is gone, and all of it goes back. */
  "came_too_late",
] as const;
export interface News {
  readonly what: (typeof newsKinds)[number];
}
