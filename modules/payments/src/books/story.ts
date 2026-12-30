import * as Schema from "effect/Schema";

import { Reason } from "../provider/reason.ts";
import { Amount, ProviderInvoice } from "../provider/values.ts";
import { ways } from "../rules/by-hand.ts";
import { Cause, Decision, endedReasons, unusableReasons } from "./rows.ts";

const Text = Schema.String;
const Cycle = Schema.Struct({ amount: Amount, from: Schema.Int, until: Schema.Int });
const because = Schema.Literals(unusableReasons);

/** What happened to a payment or a subscription. `sentences.ts` says it in words. */
export const Note = Schema.TaggedUnion({
  /** Somebody opened a payment. */
  started: { title: Text },
  /** Staff wrote a bill. */
  asked: { staff: Text, title: Text },
  /** The payment before it was never made. */
  asked_again: { staff: Text },
  on_its_way: {},
  arrived: {},
  /** Staff have the money, and no provider knows of it. */
  recorded: { staff: Text, way: Schema.Literals(ways) },
  /** The provider didn't answer, and staff found no payment there. */
  not_there: { staff: Text, provider: Text },
  at_the_door: {},
  nothing_to_pay: {},
  unusable: { because },
  /** Nobody paid, or a bank said no. */
  not_paid: { reason: Reason },
  cancelled_unpaid: {},
  /** The provider knew of the money, and this database didn't. */
  found: { provider: Text },

  going_back: { amount: Amount, cause: Cause },
  went_back: { amount: Amount },
  given_by_hand: { staff: Text },
  /** The money never came, and the buyer has to pay the period again to go on. */
  owed: {},
  /** Staff had written it down by mistake. */
  was_a_mistake: { staff: Text, reason: Text },
  /** A bank or the provider's dashboard took it, before Pakshi knew. */
  taken_back: { cause: Cause },
  /** The buyer has this much of what Pakshi still had to give back, so Pakshi doesn't send it. */
  counted: { amount: Amount },
  /** The owner won, so the buyer doesn't have this from their bank any more. */
  owed_again: { amount: Amount },
  checked_transfer: { staff: Text, taken: Text, same: Schema.Boolean },
  /** What the provider gave back was for a refund that staff had marked, so another one is owed. */
  was_marked: { staff: Text, amount: Amount, provider: Text },
  /** Money was taken back, and somebody decided that nothing else changes. */
  left_as_it_is: { staff: Text },
  /** After an appeal, `before` is what the bank said first. */
  dispute_decided: {
    refund: Text,
    amount: Amount,
    before: Schema.NullOr(Decision),
    decided: Decision,
  },
  /** It cost nothing, so only what it gave has ended. */
  cancelled: { cause: Cause },

  starts_later: {},
  took_over: {},
  charged: { card: Text },
  link_sent: {},
  card_changed: { card: Text },
  card_forgotten: {},
  /** For the next period of a plan that a restore had put on hold. */
  link_asked: {},
  /** Nothing is charged to them without their approval. */
  needs_buyer: {},
  /** Staff have to decide first. */
  paused: {},
  warned: {},
  invoice_corrected: { staff: Text, reason: Text, number: Text, once: Text },
  taking_a_break: { staff: Text, until: Schema.Int, timeZone: Text },
  /** `null` if the day has come. */
  goes_on: { staff: Schema.NullOr(Text) },
  stopped: { by: Schema.Literals(["buyer", "site"]) },
  stopped_by_staff: { staff: Text, now: Schema.Boolean },
  kept: {},
  over: { because: Schema.Literals(endedReasons) },
});
export type Note = typeof Note.Type;

/** One of two refunds, with what tells a person which one it is. */
const OfTwo = Schema.Struct({ refund: Text, cause: Cause, since: Schema.Int });

/** What only a person can decide or do. */
export const Alert = Schema.TaggedUnion({
  /**
   * Money went back, and nobody here asked for that. `pauses`: a plan waits until staff have decided.
   * `beyond`: it was more than was left of the payment.
   */
  taken_back: { cause: Cause, pauses: Schema.Boolean, beyond: Schema.Boolean },
  /**
   * The provider gave back what two refunds of ours have: `owed`, which `taken` counts for now, and
   * `marked`, which staff confirmed or which is still on hold after a restore.
   */
  which_refund: {
    held: Schema.Boolean,
    taken: Text,
    amount: Amount,
    provider: Text,
    marked: OfTwo,
    owed: OfTwo,
  },
  refund_match: { taken: Text, requested: Text, amount: Amount, provider: Text, since: Schema.Int },
  /** A dispute brought money back to a sale that somebody had cancelled. */
  won_back: { amount: Amount },
  /** The provider has money that this database knows nothing about. `back` is what went back of it. */
  unknown_money: {
    amount: Amount,
    back: Schema.optionalKey(Amount),
    /** Last inconclusive check. Keep the verified refund and dispute while the currencies differ. */
    currencyMismatchAt: Schema.optionalKey(Schema.Int),
    /** The buyer wants it back from their bank, which hasn't decided yet. */
    isDisputed: Schema.optionalKey(Schema.Boolean),
    /** A payment reference identifies a sale only within one provider account. */
    at: Schema.optionalKey(Schema.Struct({ provider: Text, account: Text, payment: Text })),
    provider: Text,
    email: Schema.NullOr(Text),
    reference: Text,
  },
  refund_failed: {
    refund: Text,
    amount: Amount,
    reason: Reason,
    retry: Schema.Literals(["automatic", "staff", "by_hand"]),
  },
  refund_restored: { refund: Text, amount: Amount, lostRequest: Schema.Boolean },
  refund_unclear: { refund: Text, amount: Amount, said: Text },
  refund_disconnected: { refund: Text, amount: Amount, provider: Text },
  /** The provider gave back another amount than it was asked for. `amount` is what is missing. */
  refund_short: { refund: Text, amount: Amount, gave: Amount, asked: Amount, provider: Text },
  refund_over: { gave: Amount, asked: Amount, provider: Text },
  /** The provider has taken it on, and the buyer still doesn't have it. */
  refund_slow: { amount: Amount, provider: Text, since: Schema.Int },
  /** Pakshi can't send it: the provider doesn't let it, or the payment is on another account. */
  refund_by_hand: { refund: Text, amount: Amount, provider: Text, account: Schema.NullOr(Text) },
  payment_unclear: { said: Text },
  schedule_unclear: { said: Text },
  schedule_mismatch: {
    provider: Text,
    schedule: Text,
    billing: Schema.Literals(["active", "stopped"]),
    invoice: Schema.NullOr(ProviderInvoice),
    reference: Text,
    paidAt: Schema.Int,
    expected: Cycle,
    collected: Cycle,
    accessUntil: Schema.NullOr(Schema.Int),
  },
  schedule_refused: { said: Text },
  /** The provider has it, and Pakshi broke while it wrote that down. */
  uncounted: { amount: Amount },
  /** The provider has another amount than Pakshi asked for, so nothing was delivered. */
  wrong_amount: { provider: Text, has: Amount, asked: Amount, reference: Text, paidAt: Schema.Int },
  /** It was opened with the keys of another merchant account. */
  other_account: { account: Text, current: Text },
  /** Nobody can pay until somebody changes something at the provider. */
  page_refused: { provider: Text, said: Text },
  keys_refused: { provider: Text, said: Text },
  /**
   * It was paid after the backup that was put back, and the provider doesn't say who paid. With an
   * `email` it needs an account, and nobody knows which one had bought it.
   */
  buyer_unknown: {
    provider: Text,
    reference: Text,
    plan: Schema.Boolean,
    email: Schema.NullOr(Text),
  },
  /** Pakshi itself failed at this payment, and went on with the others. */
  not_compared: { provider: Text },
  /** The bookkeeper's file lacks what the bank account got since then. */
  payouts_unread: { provider: Text, since: Schema.Int },
  /**
   * The bank account didn't take it. `payout` is `null` if the provider never said that it was paid.
   * `seenBy` had found it on the statement.
   */
  payout_failed: {
    payout: Schema.NullOr(Text),
    reference: Text,
    provider: Text,
    amount: Amount,
    since: Schema.Int,
    said: Schema.NullOr(Text),
    seenBy: Schema.NullOr(Text),
  },
  /** Staff didn't find it on the bank statement. */
  payout_missing: {
    payout: Text,
    reference: Text,
    provider: Text,
    amount: Amount,
    since: Schema.Int,
    staff: Text,
  },
  /** Only staff know what they took themselves since the backup was made. */
  compare_own_money: { since: Schema.Int },
  /** The provider can't say what was paid since the backup was made. */
  compare_by_hand: { provider: Text, since: Schema.Int },
});
export type Alert = typeof Alert.Type;

/** What names the alert for money that only a provider knows, by its own name there. */
export const aboutUnknown = (reference: string) => `unknown:${reference}`;
export const aboutPayout = (id: string) => `payout:${id}`;
