import { Database, RuleBroken } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";
import * as String from "effect/String";
import * as Struct from "effect/Struct";

import { payableStates, watchedStates } from "../rules/attempts.ts";
import { together, type Change } from "./change.ts";
import { Attempt, Payment, Refund, Subscription } from "./rows.ts";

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

interface Columns {
  readonly [name: string]: string | number | null;
}
const renamed = (names: Columns, rename: (name: string) => string) =>
  Object.fromEntries(Object.entries(names).map(([name, value]) => [rename(name), value]));

/** Reads and writes the rows of this module. A write is a part of a batch, for `save`. */
export class Books extends Context.Service<Books>()("@repo/payments/Books", {
  make: Effect.gen(function* () {
    const { sql, batch, guard } = yield* Database;

    /** Stops the batch if this finds something, so that everything is decided again. */
    const changedIf = (found: Statement<object>) => guard(changed, found);

    const tableOf = <Row extends { readonly id: string }>(
      name: string,
      row: Schema.Codec<Row, Columns>,
      some: Schema.Codec<Partial<Row>, Columns>,
      /** What is different once somebody has changed the row. */
      { isSame, counts }: { isSame: (row: Row) => Statement<object>; counts: boolean },
    ) => {
      const table = sql(name);
      const decode = Schema.decodeUnknownEffect(Schema.Array(row));
      const encode = Schema.encodeSync(row);
      const encodeSome = Schema.encodeSync(some);
      /** A row that doesn't fit is a mistake of ours. */
      const read = (rows: Statement<Columns>) =>
        Effect.flatMap(rows, (found) =>
          Effect.orDie(decode(found.map((one) => renamed(one, String.snakeToCamel)))),
        );

      const find = (where: Statement<object>) =>
        read(sql<Columns>`SELECT * FROM ${table} WHERE ${where} ORDER BY created_at, rowid`);
      const update = (id: string, changes: Partial<Row>) =>
        sql<object>`UPDATE ${table}
          SET ${sql.update(renamed(encodeSome(changes), String.camelToSnake))}
            ${sql.literal(counts ? ", version = version + 1" : "")}
          WHERE id = ${id}`;
      const unchanged = (one: Row): Change => ({
        checks: [
          changedIf(sql`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM ${table}
            WHERE id = ${one.id} AND ${isSame(one)})`),
        ],
        writes: [],
      });
      return {
        /** The oldest first. */
        find,
        one: (id: string | null) =>
          id === null
            ? Effect.succeed(null)
            : Effect.map(find(sql`id = ${id}`), ([found]) => found ?? null),
        /** For lists that staff page through. */
        newest: (where: Statement<object>, limit: number) =>
          read(sql<Columns>`SELECT * FROM ${table} WHERE ${where}
            ORDER BY created_at DESC, id DESC LIMIT ${limit}`),
        insert: (one: Row) =>
          sql<object>`INSERT INTO ${table} ${sql.insert(renamed(encode(one), String.camelToSnake))}`,
        update,
        /** Stops the batch if this row isn't as it was read, and then everything is decided again. */
        unchanged,
        /** Updates a row that must still be as it was read. */
        change: (one: Row, changes: Partial<Row>) =>
          together(unchanged(one), update(one.id, changes)),
      };
    };
    const byVersion = {
      isSame: ({ version }: { readonly version: number }) => sql`version = ${version}`,
      counts: true,
    };

    return {
      sql,
      /** Saves everything or nothing. */
      save: ({ checks, writes }: Change) =>
        writes.length ? Effect.asVoid(batch([...checks, ...writes])) : Effect.void,
      changedIf,
      payments: tableOf(
        "payments",
        Payment,
        Payment.mapFields(Struct.map(Schema.optionalKey)),
        byVersion,
      ),
      subscriptions: tableOf(
        "payments_subscriptions",
        Subscription,
        Subscription.mapFields(Struct.map(Schema.optionalKey)),
        byVersion,
      ),
      attempts: tableOf(
        "payments_attempts",
        Attempt,
        Attempt.mapFields(Struct.map(Schema.optionalKey)),
        {
          isSame: ({ state, looks }) => sql`state = ${state} AND looks = ${looks}`,
          counts: false,
        },
      ),
      refunds: tableOf(
        "payments_refunds",
        Refund,
        Refund.mapFields(Struct.map(Schema.optionalKey)),
        {
          isSame: ({ state, tries }) => sql`state = ${state} AND tries = ${tries}`,
          counts: false,
        },
      ),
      /** For attempts, as `canBePaid` and `isWatched` say it. */
      payable: sql`${sql.in("state", payableStates)}`,
      watched: sql`${sql.in("state", watchedStates)}`,
      /** The money that these payments have, the newest first. */
      holdings: Effect.fnUntraced(function* (ids: readonly string[]) {
        const rows = yield* sql<{ payment_id: string; source: string; amount: number }>`
          SELECT h.payment_id, h.source, h.amount FROM payments_holdings h
          LEFT JOIN payments s ON s.id = h.source
          WHERE ${sql.in("h.payment_id", [...ids, ""])} AND h.amount > 0
          ORDER BY s.paid_at DESC, h.source`;
        return Map.groupBy(rows, (row) => row.payment_id);
      }),

      /** Adds a sentence to the story that staff read. */
      note: ({ payment = null, subscription = null }: About, words: string) =>
        Effect.map(
          Clock.currentTimeMillis,
          (now) => sql<object>`INSERT INTO payments_story (payment_id, subscription_id, at, words)
            VALUES (${payment}, ${subscription}, ${now}, ${words})`,
        ),
      /** Puts something in front of staff until it is solved. `about` names it, so it is there once. */
      alertStaff: (about: string, { payment = null, subscription = null }: About, words: string) =>
        Effect.map(
          Clock.currentTimeMillis,
          (now) => sql<object>`INSERT INTO payments_attention
              (about, payment_id, subscription_id, words, at, solved_at)
            VALUES (${about}, ${payment}, ${subscription}, ${words}, ${now}, NULL)
            ON CONFLICT (about) DO UPDATE SET words = excluded.words, solved_at = NULL,
              at = CASE WHEN solved_at IS NULL THEN at ELSE excluded.at END`,
        ),
      solved: (about: string) =>
        Effect.map(
          Clock.currentTimeMillis,
          (now) => sql<object>`UPDATE payments_attention SET solved_at = ${now}
            WHERE about = ${about} AND solved_at IS NULL`,
        ),
    };
  }),
}) {
  static readonly layer = Layer.effect(Books, Books.make);
}
