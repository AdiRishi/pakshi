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

import { payableStates, watchedStates } from "../rules/attempts.ts";
import { Attempt, Payment, PaymentTerms, Refund, Subscription } from "./rows.ts";
import { aboutUnknown, Alert, Note } from "./story.ts";
import { selectColumns, tableOf } from "./table.ts";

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

/** What a note or an alert is about. */
export interface About {
  readonly payment?: string | null;
  readonly subscription?: string | null;
}

/**
 * Reads and writes the rows of this module, and nothing else writes them. Writes that belong together
 * need a `transaction` around them, with the reads that decide them.
 */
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

    /** The links that somebody has open nothing any more. */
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
        /** Nobody can pay it any more. What still arrives for it goes back. */
        close: (id: string, because: NonNullable<Payment["closedBecause"]>) =>
          payments.update(id, isClosing(because)),
        closeAll: (where: Statement<object>, because: NonNullable<Payment["closedBecause"]>) =>
          payments.updateAll(where, isClosing(because)),
        /** This much went back, or came back if it is below zero. */
        addRefunded: (id: string, amount: number) =>
          sql`UPDATE payments SET refunded = refunded + ${amount}, version = version + 1
            WHERE id = ${id}`,
      },
      subscriptions: {
        ...subscriptions,
        withoutApproval: sql`(method IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM payments_attempts WHERE id = approved_by AND ${currentApproval}))`,
        renewLinks: renewLinks("payments_subscriptions"),
        /** They are over. The clock ends their access and tells the site. */
        endAll: (where: Statement<object>, because: Subscription["endedBecause"], now: number) =>
          subscriptions.updateAll(where, {
            state: "ended",
            endedBecause: because,
            endedAt: now,
            changing: null,
            nextAt: now,
          }),
        /** Nobody is on the page of this attempt any more, so its older plans go on. */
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
        /** Money under this name isn't unknown any more, if a restored database had lost it. */
        insert: Effect.fnUntraced(function* (one: Attempt) {
          if (one.paymentId !== null) yield* pinTerms(one.paymentId);
          yield* attempts.insert(one);
          yield* solved(aboutUnknown(one.id));
        }),
        /** Whether nothing else has changed it since it was read, such as while a bank answered. */
        isStill: ({ id, state, looks }: Attempt) =>
          Effect.map(
            attempts.one(id),
            (latest) => latest?.state === state && latest.looks === looks,
          ),
      },
      refunds: {
        ...refunds,
        insert: (refund: Omit<Refund, "generation">) =>
          Effect.flatMap(generation, (current) =>
            refunds.insert({ ...refund, generation: current }),
          ),
        restored: (refund: Refund) =>
          Effect.map(generation, (current) => refund.generation !== current),
        /** The same for a refund. */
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
      /** For attempts, as `canBePaid` and `isWatched` say it. */
      payable: sql.in("state", payableStates),
      watched: sql.in("state", watchedStates),
      /** For alerts: staff choose what happens to what was bought. */
      wantsDecision: sql`alert ->> '_tag' IN ('taken_back', 'won_back')`,

      /** Which payment has the money that another one brought. */
      holdings: {
        /** What each of these has, the newest money first. */
        of: Effect.fnUntraced(function* (ids: readonly string[]) {
          const rows = yield* readHoldings(sql`
            SELECT h.payment_id AS payment, h.source, h.amount FROM payments_holdings h
            LEFT JOIN payments s ON s.id = h.source
            WHERE ${isOneOf(sql, "h.payment_id", ids)} AND h.amount > 0
            ORDER BY s.paid_at DESC, h.source`);
          return Map.groupBy(rows, ({ payment }) => payment);
        }),
        /** Who has something of the money that this one brought. */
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

      /** Adds something to the story that staff read. */
      note: ({ payment = null, subscription = null }: About, note: Note) =>
        Effect.flatMap(
          Clock.currentTimeMillis,
          (now) => sql`INSERT INTO payments_story (payment_id, subscription_id, at, note)
            VALUES (${payment}, ${subscription}, ${now}, ${writeNote(note)})`,
        ),
      /** Puts something in front of staff until it is solved. `about` names it, so it is there once. */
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
      /** The same for something that goes on. It stays off the list once staff have dealt with it. */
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
