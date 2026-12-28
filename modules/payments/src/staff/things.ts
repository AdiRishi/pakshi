import { wireMoney } from "@repo/definition/wire";
import { Database, type ReadThing } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { forStaff } from "../texts/staff/index.ts";

const Named = Schema.optionalKey(Schema.NullOr(Schema.String));
const readInput = Schema.decodeUnknownOption(
  Schema.Struct({
    payment: Named,
    /** One that a payment made, as in `{ bookings: "…" }`. */
    record: Schema.optionalKey(Schema.NullOr(Schema.Record(Schema.String, Schema.String))),
    refund: Schema.optionalKey(Schema.String),
    /** What an alert is about. */
    about: Schema.optionalKey(Schema.String),
    membership: Schema.optionalKey(Schema.String),
    id: Schema.optionalKey(Schema.String),
  }),
);
const readMade = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }));
const PaymentRow = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  currency: Schema.String,
  account_id: Schema.NullOr(Schema.String),
  refunded: Schema.Int,
  on_its_way: Schema.Int,
  failed: Schema.Int,
});

/** A payment for the activity log, with what went back of it. */
export const paymentThing: ReadThing<Database> = Effect.fnUntraced(function* (input, done) {
  const asked = Option.getOrUndefined(readInput(input));
  const made = Option.getOrUndefined(readMade(done));
  const [[collection, record] = [null, null]] = Object.entries(asked?.record ?? {});
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: PaymentRow,
    execute: () => sql`SELECT p.id, p.title, p.currency, p.account_id, p.refunded,
        coalesce(sum(r.amount) FILTER (WHERE r.state IN ('asked', 'processing')), 0) AS on_its_way,
        coalesce(sum(r.amount) FILTER (WHERE r.state IN ('failed', 'by_hand')), 0) AS failed
      FROM payments p LEFT JOIN payments_refunds r ON r.payment_id = p.id
      WHERE p.id = coalesce(${asked?.payment ?? null},
        (SELECT payment_id FROM payments_refunds WHERE id = ${asked?.refund ?? null}),
        (SELECT payment_id FROM payments_attention WHERE about = ${asked?.about ?? null}),
        (SELECT payment_id FROM payments_created
          WHERE collection = ${collection} AND record_id = ${record}),
        ${made?.id ?? null})
      GROUP BY p.id`,
  });
  const [row] = yield* read();
  if (!row) return null;
  const money = (minorUnits: number) => wireMoney(minorUnits, row.currency);
  return {
    kind: "payment",
    id: row.id,
    name: row.title,
    needs: "payments.read",
    accountId: row.account_id,
    fields: {
      refunded: { label: forStaff.said("log.refunded"), value: money(row.refunded) },
      onItsWay: {
        label: forStaff.said("log.onItsWay"),
        value: money(row.on_its_way),
      },
      failed: {
        label: forStaff.said("log.failed"),
        value: money(row.failed),
      },
    },
  };
});

const PayoutRow = Schema.Struct({
  id: Schema.String,
  provider: Schema.String,
  reference: Schema.String,
  checked: Schema.NullOr(Schema.String),
});
const readPayout = Schema.decodeUnknownOption(Schema.Struct({ payout: Schema.String }));

/** A payout for the activity log, with whether staff found it on the bank statement. */
export const payoutThing: ReadThing<Database> = Effect.fnUntraced(function* (input) {
  const payout = Option.getOrUndefined(readPayout(input))?.payout ?? null;
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: PayoutRow,
    execute: () =>
      sql`SELECT id, provider, reference, checked FROM payments_payouts WHERE id = ${payout}`,
  });
  const [row] = yield* read();
  if (!row) return null;
  const { id, provider, reference, checked } = row;
  return {
    kind: "payout",
    id,
    name: forStaff.said("log.payout", { provider, reference }),
    needs: "payments.read",
    fields: {
      inBank: {
        label: forStaff.said("log.inBank"),
        value: checked === null ? null : checked === "arrived",
      },
    },
  };
});

const SubscriptionRow = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  account_id: Schema.NullOr(Schema.String),
  renews: Schema.BooleanFromBit,
  is_over: Schema.BooleanFromBit,
});

export const subscriptionThing: ReadThing<Database> = Effect.fnUntraced(function* (input) {
  const asked = Option.getOrUndefined(readInput(input));
  const membership = asked?.membership ?? asked?.id ?? null;
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: SubscriptionRow,
    execute:
      () => sql`SELECT id, title, account_id, renews, state IN ('ended', 'replaced') AS is_over
      FROM payments_subscriptions WHERE id = ${membership}`,
  });
  const [row] = yield* read();
  if (!row) return null;
  return {
    kind: "subscription",
    id: row.id,
    name: row.title,
    needs: "payments.read",
    accountId: row.account_id,
    fields: {
      renews: { label: forStaff.said("log.renews"), value: row.renews },
      isOver: { label: forStaff.said("log.isOver"), value: row.is_over },
    },
  };
});
