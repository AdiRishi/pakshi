import { Database, isOneOf, Jobs, rowsOf, tellSoon } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";
import * as String from "effect/String";
import * as Struct from "effect/Struct";

import type { Standing } from "../provider/index.ts";
import { payableStates, watchedStates } from "../rules/attempts.ts";
import { Attempt, Payment, PaymentTerms, Refund, Subscription } from "./rows.ts";
import { aboutUnknown, Alert, Note } from "./story.ts";
import { selectColumns, tableOf } from "./table.ts";

type ReceiptSource =
  | Attempt
  | { kind: "scheduled"; id: null; provider: string; account: string; paymentId: string };

type Receipt = Pick<Extract<Standing, { state: "paid" }>, "reference" | "amount" | "at">;

const writeNote = Schema.encodeSync(Schema.fromJsonString(Note));
const writeAlert = Schema.encodeSync(Schema.fromJsonString(Alert));
const readHoldings = rowsOf(
  Schema.Struct({ payment: Schema.String, source: Schema.String, amount: Schema.Int }),
);

// Restores can share a timestamp with a checkout or a refund. Each adds a row to the snapshot.
export const restoreGeneration = (sql: SqlClient) =>
  sql`SELECT count(*) AS generation FROM pakshi_restores WHERE restored_at > 0`;
const readGeneration = Schema.decodeUnknownEffect(
  Schema.Tuple([Schema.Struct({ generation: Schema.Int })]),
);
const readAt = rowsOf(Schema.Struct({ at: Schema.Int }));

const OfferedTerms = Schema.Struct({
  ...PaymentTerms.fields,
  accountId: Payment.fields.accountId,
  buyerEmail: Payment.fields.buyerEmail,
});
const readTerms = rowsOf(OfferedTerms);

export interface About {
  readonly payment?: string | null;
  readonly subscription?: string | null;
}

/** Keep related writes and the reads that decide them in the same transaction. */
export class Books extends Context.Service<Books>()("@repo/payments/Books", {
  make: Effect.gen(function* () {
    const database = yield* Database;
    const { sql } = database;
    const jobs = yield* Jobs;
    const soon = tellSoon.pipe(
      Effect.provideService(Database, database),
      Effect.provideService(Jobs, jobs),
    );

    const generation = restoreGeneration(sql).pipe(
      Effect.flatMap((rows) => Effect.orDie(readGeneration(rows))),
      Effect.map(([row]) => row.generation),
    );
    const currentApproval = sql`state = 'paid' AND agreement_after = (${restoreGeneration(sql)})`;
    const termColumns = sql.literal(
      Object.keys(PaymentTerms.fields).map(String.camelToSnake).join(", "),
    );
    const pinTerms = (id: string) =>
      sql`INSERT INTO payments_terms (payment_id, terms, ${termColumns}, account_id, buyer_email)
        SELECT id, terms, ${termColumns}, account_id, iif(account_id IS NULL, buyer_email, NULL)
        FROM payments WHERE id = ${id} ON CONFLICT (payment_id, terms) DO NOTHING`;
    const offered = Effect.fnUntraced(function* (payment: Payment, revision = payment.terms) {
      const [offer] = yield* readTerms(sql`SELECT ${sql.literal(selectColumns(OfferedTerms.fields))}
        FROM payments_terms WHERE payment_id = ${payment.id} AND terms = ${revision}`);
      if (!offer) return yield* Effect.die(new Error(`Missing terms for payment ${payment.id}.`));
      const { accountId, buyerEmail, ...terms } = offer;
      // A late refund notice must not go to the recipient of a replacement offer.
      const sameRecipient =
        accountId !== null ? accountId === payment.accountId : buyerEmail === payment.buyerEmail;
      return {
        ...payment,
        ...terms,
        terms: revision,
        buyerEmail: revision === payment.terms || sameRecipient ? payment.buyerEmail : null,
      };
    });

    const payments = tableOf(
      sql,
      "payments",
      Payment,
      Payment.mapFields(Struct.map(Schema.optionalKey)),
      { counts: true },
    );
    const subscriptions = tableOf(
      sql,
      "payments_subscriptions",
      Subscription,
      Subscription.mapFields(Struct.map(Schema.optionalKey)),
      { counts: true },
    );
    const attempts = tableOf(
      sql,
      "payments_attempts",
      Attempt,
      Attempt.mapFields(Struct.map(Schema.optionalKey)),
    );
    const refunds = tableOf(
      sql,
      "payments_refunds",
      Refund,
      Refund.mapFields(Struct.map(Schema.optionalKey)),
    );
    const isClosing = (because: NonNullable<Payment["closedBecause"]>) =>
      ({ state: "closed", closedBecause: because, heldUntil: null }) as const;

    const renewLinks = (table: string) => (where: Statement<object>) =>
      sql`UPDATE ${sql(table)} SET secret = lower(hex(randomblob(20))), version = version + 1
        WHERE ${where}`;

    const solved = (about: string) =>
      Effect.flatMap(
        Clock.currentTimeMillis,
        (now) => sql`UPDATE payments_attention SET solved_at = ${now}
          WHERE about = ${about} AND solved_at IS NULL`,
      );

    return {
      sql,
      payments: {
        ...payments,
        pinTerms,
        offered,
        latest: (where: Statement<object>, limit: number) =>
          payments.find(where, sql`coalesce(paid_at, created_at) DESC, id DESC LIMIT ${limit}`),
        renewLinks: renewLinks("payments"),
        /** Settlement refunds late payments after closure. */
        close: (id: string, because: NonNullable<Payment["closedBecause"]>) =>
          payments.update(id, isClosing(because)),
        closeAll: (where: Statement<object>, because: NonNullable<Payment["closedBecause"]>) =>
          payments.updateAll(where, isClosing(because)),
        /** A negative amount reverses a refund. */
        addRefunded: (id: string, amount: number) =>
          sql`UPDATE payments SET refunded = refunded + ${amount}, version = version + 1
            WHERE id = ${id}`,
      },
      subscriptions: {
        ...subscriptions,
        withoutApproval: sql`(method IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM payments_attempts WHERE id = approved_by AND ${currentApproval}))`,
        renewLinks: renewLinks("payments_subscriptions"),
        /** The renewal job still needs to revoke access and notify the site. */
        endAll: (where: Statement<object>, because: Subscription["endedBecause"], now: number) =>
          subscriptions.updateAll(where, {
            state: "ended",
            endedBecause: because,
            endedAt: now,
            changing: null,
            nextAt: now,
          }),
        /** An abandoned replacement must leave the previous subscriptions running. */
        clearChanging: (attempt: string) =>
          subscriptions.updateAll(sql`changing = ${attempt}`, { changing: null }),
      },
      attempts: {
        ...attempts,
        generation,
        hasCurrentApproval: (id: string) =>
          Effect.map(
            sql`SELECT 1 FROM payments_attempts WHERE id = ${id} AND ${currentApproval}`,
            (rows) => rows.length > 0,
          ),
        // A restore can leave an alert for an attempt missing from the backup.
        insert: Effect.fnUntraced(function* (one: Attempt) {
          if (one.paymentId !== null) yield* pinTerms(one.paymentId);
          yield* attempts.insert(one);
          yield* solved(aboutUnknown(one.id));
        }),
        // A later lookup can correct the amount or report a reversal. Keep the first receipt.
        recordReceipt: (
          { id, provider, account, kind, paymentId }: ReceiptSource,
          { reference, amount, at }: Receipt,
        ) =>
          sql`INSERT INTO payments_receipts
              (provider, account, reference, attempt_id, scheduled_payment, amount, currency, paid_at)
            VALUES (${provider}, ${account}, ${reference}, ${id}, ${kind === "scheduled" ? paymentId : null},
              ${amount.minorUnits}, ${amount.currency}, ${at.getTime()})
            ON CONFLICT (provider, account, reference) DO UPDATE SET attempt_id = excluded.attempt_id
              WHERE attempt_id IS NULL AND excluded.attempt_id IS NOT NULL
                AND scheduled_payment = excluded.scheduled_payment`,
        // A provider reply may arrive after another worker has updated the attempt.
        isStill: ({ id, state, looks }: Attempt) =>
          Effect.map(
            attempts.one(id),
            (latest) => latest?.state === state && latest.looks === looks,
          ),
      },
      refunds: {
        ...refunds,
        named: (attemptId: string, name: string) =>
          Effect.map(
            refunds.find(sql`attempt_id = ${attemptId} AND name = ${name}`),
            ([refund]) => refund,
          ),
        insert: (refund: Omit<Refund, "generation">) =>
          Effect.flatMap(generation, (current) =>
            refunds.insert({ ...refund, generation: current }),
          ),
        restored: (refund: Refund) =>
          Effect.map(generation, (current) => refund.generation !== current),
        isStill: ({ id, state, tries, failures, amount }: Refund) =>
          Effect.map(
            refunds.one(id),
            (latest) =>
              latest?.state === state &&
              latest.tries === tries &&
              latest.failures === failures &&
              latest.amount === amount,
          ),
      },
      payable: sql.in("state", payableStates),
      watched: sql.in("state", watchedStates),
      /**
       * After a reversal, staff can cancel the purchase, refund the rest or leave it unchanged.
       * If a dispute restores funds after cancellation, staff decide whether to keep or refund them.
       */
      wantsDecision: sql`alert ->> '_tag' IN ('taken_back', 'won_back')`,

      // A payment can use credit from earlier payments. Refunds draw on the newest source first.
      holdings: {
        of: Effect.fnUntraced(function* (ids: readonly string[]) {
          const rows = yield* readHoldings(sql`
            SELECT h.payment_id AS payment, h.source, h.amount FROM payments_holdings h
            LEFT JOIN payments s ON s.id = h.source
            WHERE ${isOneOf(sql, "h.payment_id", ids)} AND h.amount > 0
            ORDER BY s.paid_at DESC, h.source`);
          return Map.groupBy(rows, ({ payment }) => payment);
        }),
        from: (source: string) =>
          readHoldings(sql`SELECT payment_id AS payment, source, amount FROM payments_holdings
            WHERE source = ${source} AND amount > 0 ORDER BY payment_id`),
        add: (payment: string, source: string, amount: number) =>
          sql`INSERT INTO payments_holdings (payment_id, source, amount)
            VALUES (${payment}, ${source}, ${amount})
            ON CONFLICT (payment_id, source) DO UPDATE SET amount = amount + excluded.amount`,
        take: (payment: string, source: string, amount: number) =>
          sql`UPDATE payments_holdings SET amount = amount - ${amount}
            WHERE payment_id = ${payment} AND source = ${source}`,
      },

      note: ({ payment = null, subscription = null }: About, note: Note) =>
        Effect.flatMap(
          Clock.currentTimeMillis,
          (now) => sql`INSERT INTO payments_story (payment_id, subscription_id, at, note)
            VALUES (${payment}, ${subscription}, ${now}, ${writeNote(note)})`,
        ),
      /** Reusing `about` reopens a resolved alert. */
      alertStaff: (about: string, { payment = null, subscription = null }: About, alert: Alert) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const [written] = yield* readAt(sql`INSERT INTO payments_attention
              (about, payment_id, subscription_id, alert, at, solved_at)
            VALUES (${about}, ${payment}, ${subscription}, ${writeAlert(alert)}, ${now}, NULL)
            ON CONFLICT (about) DO UPDATE SET alert = excluded.alert, solved_at = NULL,
              at = CASE WHEN solved_at IS NULL THEN at ELSE excluded.at END
            RETURNING at`);
          if (written?.at === now) yield* soon;
        }),
      /** A recurring condition must stay off the list after staff resolve it. */
      alertOnce: (about: string, { payment = null, subscription = null }: About, alert: Alert) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const written = yield* sql`INSERT INTO payments_attention
              (about, payment_id, subscription_id, alert, at)
            VALUES (${about}, ${payment}, ${subscription}, ${writeAlert(alert)}, ${now})
            ON CONFLICT (about) DO NOTHING RETURNING at`;
          if (written.length) yield* soon;
        }),
      solved,
    };
  }),
}) {
  static readonly layer = Layer.effect(Books, Books.make);
}
