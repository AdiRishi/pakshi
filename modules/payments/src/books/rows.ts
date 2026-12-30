import { OpensItems } from "@repo/access/contract";
import { PlaceSchema } from "@repo/addresses/schema";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import { BusinessBuyer } from "@repo/invoices/contract";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { Amount, Method } from "../provider/values.ts";
import { attemptKinds, attemptStates } from "../rules/attempts.ts";
import { periods } from "../rules/periods.ts";
import { Asked } from "./asked.ts";

const Bit = Schema.BooleanFromBit;
const Text = Schema.NullOr(Schema.String);
const Time = Schema.Int;
const Maybe = Schema.NullOr(Schema.Int);
const json = <S extends Schema.Constraint>(schema: S) => Schema.fromJsonString(schema);

const Every = Schema.Literals(periods);
export const RecordName = Schema.Struct({ collection: Schema.String, id: Schema.String });
const Metadata = Schema.Record(Schema.String, Schema.String);
/** One thing of a sale, with what it costs in the currency of the payment. */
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
export const endedReasons = ["refunded", "not_renewed", "payment_failed", "removed"] as const;
export type EndedReason = (typeof endedReasons)[number];

/** Why money that arrived pays for nothing, so that all of it goes back. */
export const unusableReasons = [
  "paid_already",
  "cancelled",
  /** The price or the thing changed after the buyer agreed. */
  "terms_changed",
  "owned",
  "same_plan",
  "other_plan",
  /** The older plan ended, or the credit from it went back. */
  "older_plan_changed",
  "plan_over",
  "place_gone",
  "sold_out",
  "undeliverable",
] as const;
export type UnusableReason = (typeof unusableReasons)[number];

/** How a dispute ended for the site's owner. */
export const Decision = Schema.Literals(["won", "lost"]);

/** Who or what sent money back. */
export const Cause = Schema.TaggedUnion({
  site: {},
  staff: { name: Schema.String },
  unusable: { because: Schema.Literals(unusableReasons) },
  dispute: { amount: Amount, decided: Schema.NullOr(Decision) },
  dashboard: { amount: Amount, provider: Schema.String },
  /** Pakshi asked for it, and the database was put back since. */
  forgotten: { amount: Amount, provider: Schema.String },
  /** Staff had written the money down by mistake, so there is none to give back. */
  mistake: { name: Schema.String, reason: Schema.String },
});
export type Cause = typeof Cause.Type;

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

const recurringFields = {
  title: Schema.String,
  /** What the tax office calls it, such as a SAC code in India. */
  taxCode: Text,
  price: Schema.Int,
  currency: Schema.String,
  opens: Schema.NullOr(json(OpensItems)),
  /** After so many payments it is all paid, and what was bought is theirs. */
  times: Maybe,
};
export const recurringTerms = (row: Payment | Subscription) =>
  Struct.pick(row, Struct.keys(recurringFields));

const Tax = SiteDefinitionSchema.fields.payments.schema.fields.tax.schema;
export const PaymentTerms = Schema.Struct({
  ...recurringFields,
  /** Each new billing period has its own inclusive tax. Shop orders handle tax separately. */
  tax: Schema.NullOr(json(Tax)),
  every: Schema.NullOr(Every),
  /** What a plan costs the first time, if that is another amount. */
  firstPrice: Maybe,
  opensUntil: Maybe,
});
export type PaymentTerms = typeof PaymentTerms.Type;

export const Payment = Schema.Struct({
  id: Schema.String,
  purchase: Text,
  extension: Text,
  secret: Schema.String,
  ...PaymentTerms.fields,
  amount: Schema.Int,
  credit: Schema.Int,
  /** The payment ID on first issue, a fresh UUID for each replacement. */
  terms: Schema.String,
  refunded: Schema.Int,
  /** The ID of the order of the shop that it pays for. */
  goods: Text,
  /** The name of a bill that staff wrote. It stays open until somebody pays it or takes it back. */
  bill: Text,
  /** The values are kept with the records that are held for it. */
  creates: json(Schema.Array(RecordName)),
  heldUntil: Maybe,
  forCollection: Text,
  forId: Text,
  once: Text,
  buyerName: Text,
  /** Whether the name was written for this sale. Whoever pays for somebody else reads no other. */
  nameIsGiven: Bit,
  buyerEmail: Text,
  /** For the tax and the invoice. It can be a country and a region alone. */
  buyerPlace: Schema.NullOr(json(PlaceSchema)),
  billing: Schema.NullOr(json(BusinessBuyer)),
  accountId: Text,
  guest: Text,
  metadata: json(Metadata),
  returnTo: Schema.String,
  cameFrom: Schema.String,
  language: Schema.String,
  /** Nobody knows what the buyer reads, so the page for paying takes the language of the browser. */
  followsBrowser: Bit,
  /** `waiting`: the first payment of a plan that starts when older ones end. */
  state: Schema.Literals(["open", "waiting", "processing", "paid", "closed"]),
  /** The last try failed, and the buyer can try again. */
  failedAt: Maybe,
  closedBecause: Schema.NullOr(Schema.Literals(closedReasons)),
  /** When what was bought was cancelled. The money can go back without that. */
  cancelledAt: Maybe,
  /** Staff had written down money that never came. */
  mistaken: Bit,
  /** The payment that takes the place of this one, because the buyer still has to pay. */
  instead: Text,
  subscriptionId: Text,
  renewal: Bit,
  deal: Schema.NullOr(json(Deal)),
  /** The last day to pay it, such as "2027-03-04", for a bill of staff. */
  dueOn: Text,
  /** When the buyer hears of it again. `null` once they have. */
  remindAt: Maybe,
  /** The attempt that brought the money. */
  paidBy: Text,
  createdAt: Time,
  paidAt: Maybe,
  version: Schema.Int,
});
export type Payment = typeof Payment.Type;

export const Subscription = Schema.Struct({
  id: Schema.String,
  extension: Text,
  secret: Schema.String,
  ...recurringFields,
  every: Every,
  /** How many of them are made. */
  timesPaid: Schema.Int,
  recordCollection: Text,
  recordId: Text,
  /** The name of what is paid in parts for that record. */
  once: Text,
  /** A subscription created the record, so it goes when nobody pays for it any more. */
  madeRecord: Bit,
  buyerName: Text,
  nameIsGiven: Bit,
  buyerEmail: Text,
  /** For the tax and the invoice. It can be a country and a region alone. */
  buyerPlace: Schema.NullOr(json(PlaceSchema)),
  billing: Schema.NullOr(json(BusinessBuyer)),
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
  /** The buyer checkout or card setup that authorized this method for this plan. */
  approvedBy: Text,
  /** A provider schedule keeps its calendar and owner even after collection stops. */
  scheduleZone: Text,
  scheduleReference: Text,
  scheduleCheck: Maybe,
  /** The provider could have collected the next payment, but it cannot yet count for the period. */
  scheduleUnsettled: Bit,
  failedAt: Maybe,
  failures: Schema.Int,
  reminders: Schema.Int,
  /** The buyer has yet to hear of the next charge, which is long ahead or more than the last one. */
  warns: Bit,
  /** The bank wants the buyer's approval each time. */
  needsBuyer: Bit,
  /** Staff have to decide about its money first, so it goes on and nothing is charged. */
  paused: Bit,
  /** It opens nothing until then. `paidUntil` has moved by as long as that. */
  pausedUntil: Maybe,
  /** Since then the running period counts as unpaid, because staff had written it down by mistake. */
  owedSince: Maybe,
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

/** The address of a provider's page, by itself or inside Pakshi's page. */
const Page = Schema.Struct({
  kind: Schema.Literals(["redirect", "frame"]),
  url: Schema.String,
});

/** Whoever said yes on the payment page. That can be somebody else than the buyer. */
export const Payer = Schema.Struct({
  accountId: Text,
  /** Their browser, if they weren't signed in. */
  guest: Text,
  /** Of their account, or what they gave. `null` if they pay what names somebody else. */
  email: Text,
  name: Text,
  /** For the tax and the invoice. */
  place: Schema.NullOr(PlaceSchema),
  billing: Schema.NullOr(BusinessBuyer),
  language: Schema.String,
});
export type Payer = typeof Payer.Type;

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
  /** Absent for money taken by hand and after erasure of a completed purchase. */
  asked: json(Schema.NullOr(Asked)),
  /** Completed restores when the buyer was asked to approve recurring charges. */
  agreementAfter: Maybe,
  terms: Text,
  deal: Schema.NullOr(json(Deal)),
  /** `null` if nobody was there, as for a charge. */
  payer: Schema.NullOr(json(Payer)),
  state: Schema.Literals(attemptStates),
  theirs: Text,
  /** Where the buyer pays, once the provider has said it. */
  page: Schema.NullOr(json(Page)),
  reference: Text,
  expiresAt: Maybe,
  /** When Pakshi asks how it stands. It says nothing else. */
  lookAt: Maybe,
  looks: Schema.Int,
  /** The provider didn't answer the last question, and has been silent since then. */
  silentSince: Maybe,
  createdAt: Time,
  paidAt: Maybe,
  /** When it last failed. Money can still come after that. */
  failedAt: Maybe,
  declined: Bit,
});
export type Attempt = typeof Attempt.Type;

export const Refund = Schema.Struct({
  /** A restore can lose a manual transfer made after this request. */
  generation: Schema.Int,
  id: Schema.String,
  /** A request can draw on several sources and leave more than one refund per source. */
  request: Schema.String,
  /** The payment that had the money, and the one that brought it. */
  paymentId: Schema.String,
  source: Schema.String,
  attemptId: Schema.String,
  amount: Schema.Int,
  currency: Schema.String,
  kind: Schema.Literals(refundKinds),
  cause: json(Cause),
  state: Schema.Literals(["asked", "processing", "done", "failed", "by_hand"]),
  /** Our name for it at the provider. A new try after a bank refused has a new one. */
  name: Schema.String,
  /**
   * Unanswered checks while sending. Once done, zero for routine checks or the attempt
   * number starting at one when a notice or restore calls for verification.
   */
  tries: Schema.Int,
  /** How often a bank refused it or sent it back. */
  failures: Schema.Int,
  lookAt: Maybe,
  createdAt: Time,
  doneAt: Maybe,
  /**
   * The day on which the books count it: when it was decided, or when it went back after a bank had
   * refused it. `null` while nothing is on its way, and for one that is done if the buyer has this
   * money from somewhere else.
   */
  countsAt: Maybe,
  /**
   * Where money from outside was taken off, because a dispute can bring it back: a payment that had
   * it, or a `refund` of ours that still had to give it back.
   */
  took: json(
    Schema.Array(Schema.Struct({ payment: Schema.String, amount: Schema.Int, refund: Text })),
  ),
});
export type Refund = typeof Refund.Type;

type Given<Row, Defaults extends keyof Row> = Omit<Row, Defaults> & Partial<Pick<Row, Defaults>>;

/** A question to a provider that nobody has asked yet. */
export const newAttempt = (
  attempt: Given<
    Attempt,
    | "agreementAfter"
    | "payer"
    | "state"
    | "theirs"
    | "page"
    | "reference"
    | "expiresAt"
    | "looks"
    | "silentSince"
    | "paidAt"
    | "declined"
    | "failedAt"
  >,
): Attempt => ({
  agreementAfter: null,
  payer: null,
  state: "asked",
  theirs: null,
  page: null,
  reference: null,
  expiresAt: null,
  looks: 0,
  silentSince: null,
  paidAt: null,
  failedAt: null,
  declined: false,
  ...attempt,
});

/** Money that Pakshi gives back, and that it hasn't asked the provider for. */
export const newRefund = (
  refund: Given<
    Omit<Refund, "name" | "countsAt" | "generation">,
    "state" | "tries" | "failures" | "doneAt" | "took"
  >,
): Omit<Refund, "generation"> => ({
  name: refund.id,
  state: "asked",
  tries: 0,
  failures: 0,
  doneAt: null,
  countsAt: refund.createdAt,
  took: [],
  ...refund,
});

/**
 * What the buyer said yes to. An attempt keeps the deal that they saw on the page, and a payment for
 * the next period has one before anybody is asked.
 */
export const dealOf = (payment: Payment, attempt: Attempt) => attempt.deal ?? payment.deal;

export const recordFor = ({ forCollection, forId }: Pick<Payment, "forCollection" | "forId">) =>
  forCollection !== null && forId !== null ? { collection: forCollection, id: forId } : null;
export const recordOf = ({
  recordCollection,
  recordId,
}: Pick<Subscription, "recordCollection" | "recordId">) =>
  recordCollection !== null && recordId !== null
    ? { collection: recordCollection, id: recordId }
    : null;
