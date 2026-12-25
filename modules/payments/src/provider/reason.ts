import * as Schema from "effect/Schema";

/** Why nobody paid, or why a refund failed. Staff read it as a sentence in their own language. */
export const Reason = Schema.Struct({
  because: Schema.Literals([
    /** The time to pay is over. */
    "nobody_paid",
    /** What it should pay for ended before the provider heard of it. */
    "not_needed",
    /** The buyer's bank said no. */
    "declined",
    /** The bank wants the buyer to approve it. */
    "needs_buyer",
    /** The buyer or the bank ended the agreement, or the provider lost the card. */
    "agreement_over",
    /** A refund came back from the buyer's bank. */
    "refund_returned",
    /** The provider said no, and nothing happened. */
    "refused",
  ]),
  /** The word or the sentence of the bank or the provider, without a key or a card in it. */
  said: Schema.NullOr(Schema.String),
});
export type Reason = typeof Reason.Type;
