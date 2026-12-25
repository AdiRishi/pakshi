import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as String from "effect/String";

import { attemptKinds, attemptStates } from "../rules/attempts.ts";

const Bit = Schema.BooleanFromBit;
const Text = Schema.NullOr(Schema.String);
const Time = Schema.Int;
const Maybe = Schema.NullOr(Schema.Int);
const json = <S extends Schema.Constraint>(schema: S) => Schema.fromJsonString(schema);

export const Opens = Schema.Record(Schema.String, Schema.Array(Schema.String));
const Every = Schema.Literals(["month", "year"]);
export const RecordName = Schema.Struct({ collection: Schema.String, id: Schema.String });
const Metadata = Schema.Record(Schema.String, Schema.String);
const Calendar = Schema.Struct({ from: Time, periods: Schema.Int });

/** What a payment for a plan pays for, as the buyer saw it. */
export const Deal = Schema.Struct({
  starts: Time,
  until: Time,
  calendar: Calendar,
  /** It starts when older plans end, and is charged then. */
  waits: Schema.Boolean,
  /** The charge for this time. */
  due: Schema.Int,
  /** The older plans that stop, by the ID of the subscription whose time it is. */
  stops: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      renewsAs: Schema.String,
      at: Time,
      credit: Schema.Int,
    }),
  ),
  /** Plans beside it that the buyer wants to stop at the end of their time. */
  cancels: Schema.Array(Schema.String),
});
export type Deal = typeof Deal.Type;

/** Why nobody can pay a payment any more. */
const closedReasons = [
  "other_buyer",
  "started_another",
  /** The plan stopped, or another one took its place. */
  "not_needed",
  "cancelled",
  /** The bank didn't pay, and what was held is free again. */
  "failed",
  "record_deleted",
  "account_deleted",
  /** Nobody came back for months. */
  "forgotten",
] as const;

/** Why a subscription is over. A site gets the same words with `subscription.ended`. */
const endedReasons = ["refunded", "not_renewed", "payment_failed", "removed"] as const;
export type EndedReason = (typeof endedReasons)[number];

const refundKinds = [
  /** Pakshi gives it back, because the site or staff said so. */
  "asked",
  /** Pakshi gives it back, because nothing could be delivered for it. */
  "undelivered",
  /** The buyer's bank took it. */
  "dispute",
  /** Somebody gave it back in the provider's dashboard. */
  "dashboard",
] as const;

export const Payment = Schema.Struct({
  id: Schema.String,
  purchase: Text,
  extension: Text,
  secret: Schema.String,
  title: Schema.String,
  price: Schema.Int,
  amount: Schema.Int,
  currency: Schema.String,
  credit: Schema.Int,
  /** Goes up when the site starts it again with another price or something else. */
  terms: Schema.Int,
  refunded: Schema.Int,
  /** The values are kept with the records that are held for it. */
  creates: json(Schema.Array(RecordName)),
  heldUntil: Maybe,
  opens: Schema.NullOr(json(Opens)),
  opensUntil: Maybe,
  every: Schema.NullOr(Every),
  forCollection: Text,
  forId: Text,
  once: Text,
  buyerName: Text,
  buyerEmail: Text,
  accountId: Text,
  guest: Text,
  metadata: json(Metadata),
  returnTo: Schema.String,
  cameFrom: Schema.String,
  language: Schema.String,
  /** `waiting`: the first payment of a plan that starts when older ones end. */
  state: Schema.Literals(["open", "waiting", "processing", "paid", "closed"]),
  /** The last try failed, and the buyer can try again. */
  failedAt: Maybe,
  closedBecause: Schema.NullOr(Schema.Literals(closedReasons)),
  /** When something for nothing was cancelled. A payment with money has its refunds for that. */
  cancelledAt: Maybe,
  subscriptionId: Text,
  renewal: Bit,
  deal: Schema.NullOr(json(Deal)),
  /** The attempt that brought the money. */
  paidBy: Text,
  createdAt: Time,
  paidAt: Maybe,
  version: Schema.Int,
});
export type Payment = typeof Payment.Type;

/** A card or an account that the provider keeps for later charges. */
export const Method = Schema.Struct({ reference: Schema.String, label: Schema.String });

export const Subscription = Schema.Struct({
  id: Schema.String,
  extension: Text,
  secret: Schema.String,
  title: Schema.String,
  price: Schema.Int,
  currency: Schema.String,
  every: Every,
  opens: Schema.NullOr(json(Opens)),
  recordCollection: Text,
  recordId: Text,
  /** A subscription created the record, so it goes when nobody pays for it any more. */
  madeRecord: Bit,
  buyerName: Text,
  buyerEmail: Text,
  accountId: Text,
  guest: Text,
  metadata: json(Metadata),
  language: Schema.String,
  returnTo: Schema.String,
  state: Schema.Literals(["waiting", "active", "ended", "replaced"]),
  renews: Bit,
  startsAt: Time,
  countedFrom: Time,
  periods: Schema.Int,
  paidFrom: Time,
  paidUntil: Time,
  lastPayment: Text,
  /** The payment for the period that comes next, once there is one. */
  nextPayment: Text,
  provider: Text,
  account: Text,
  method: Schema.NullOr(json(Method)),
  failedAt: Maybe,
  failures: Schema.Int,
  reminders: Schema.Int,
  /** The bank wants the buyer's approval each time. */
  needsBuyer: Bit,
  replacedBy: Text,
  /** The attempt that pays for a plan that would replace this one. */
  changing: Text,
  endedBecause: Schema.NullOr(Schema.Literals(endedReasons)),
  endedAt: Maybe,
  /** The records that went with it. */
  removed: Schema.NullOr(json(Schema.Array(RecordName))),
  nextAt: Maybe,
  createdAt: Time,
  version: Schema.Int,
});
export type Subscription = typeof Subscription.Type;

export const Attempt = Schema.Struct({
  id: Schema.String,
  paymentId: Text,
  subscriptionId: Text,
  kind: Schema.Literals(attemptKinds),
  number: Schema.Int,
  provider: Schema.String,
  account: Schema.String,
  amount: Schema.Int,
  currency: Schema.String,
  asked: Schema.String,
  terms: Schema.Int,
  deal: Schema.NullOr(json(Deal)),
  state: Schema.Literals(attemptStates),
  theirs: Text,
  reference: Text,
  reason: Text,
  expiresAt: Maybe,
  /** When Pakshi asks how it stands. It says nothing else. */
  lookAt: Maybe,
  looks: Schema.Int,
  createdAt: Time,
  paidAt: Maybe,
});
export type Attempt = typeof Attempt.Type;

export const Refund = Schema.Struct({
  id: Schema.String,
  /** The refunds of one decision have the same. */
  request: Schema.String,
  /** The payment that had the money, and the one that brought it. */
  paymentId: Schema.String,
  source: Schema.String,
  attemptId: Schema.String,
  amount: Schema.Int,
  currency: Schema.String,
  kind: Schema.Literals(refundKinds),
  /** For staff, in a sentence. */
  why: Schema.String,
  target: Text,
  once: Text,
  asked: Maybe,
  state: Schema.Literals(["asked", "processing", "done", "failed", "by_hand"]),
  /** Our name for it at the provider. A new try after a bank refused has a new one. */
  name: Schema.String,
  tries: Schema.Int,
  reason: Text,
  lookAt: Maybe,
  createdAt: Time,
  doneAt: Maybe,
});
export type Refund = typeof Refund.Type;

/** Reads rows as this module names their columns. A row that doesn't fit is a mistake of ours. */
export const rowsOf = <Row>(schema: Schema.Codec<Row, unknown>) => {
  const decode = Schema.decodeUnknownEffect(Schema.Array(schema));
  return (rows: readonly object[]) =>
    Effect.orDie(
      decode(
        rows.map((row) =>
          Object.fromEntries(
            Object.entries(row).map(([name, value]) => [String.snakeToCamel(name), value]),
          ),
        ),
      ),
    );
};

export const recordFor = ({ forCollection, forId }: Pick<Payment, "forCollection" | "forId">) =>
  forCollection !== null && forId !== null ? { collection: forCollection, id: forId } : null;
export const recordOf = ({
  recordCollection,
  recordId,
}: Pick<Subscription, "recordCollection" | "recordId">) =>
  recordCollection !== null && recordId !== null
    ? { collection: recordCollection, id: recordId }
    : null;
