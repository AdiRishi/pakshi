import type { D1PreparedStatement } from "@cloudflare/workers-types";
import type { Confirmation } from "@repo/checkout";
import type { Quote } from "@repo/quotes";
import type { Effect } from "effect";

export interface QuoteKey {
  readonly buyer: string;
  readonly quoteId: string;
}

export interface QuoteClaim extends QuoteKey {
  readonly customerId?: string;
  readonly recipientId?: string;
}

export interface QuotePayment extends QuoteKey {
  readonly checkoutId: string;
  readonly amount: number;
  readonly currency: string;
}

export interface QuoteReview {
  readonly terms: Quote;
  readonly customerId: string | null;
  /** What happened to the goods. Null until the buyer accepts the quote. */
  readonly state: "held" | "paid" | "released" | null;
  /** Gift credit that went back to the card, in minor units. */
  readonly giftReturned: number;
}

type Refusal = Extract<Confirmation, { readonly status: "blocked" }>["reason"];

/** A module that prices sales and holds the goods in them, such as Commerce. */
export interface QuoteSource {
  review(key: QuoteKey): Effect.Effect<QuoteReview | null>;
  /** Holds the goods and runs `reserveCheckout` in the same batch, immediately after the hold. */
  accept(
    claim: QuoteClaim,
    reserveCheckout: D1PreparedStatement,
  ): Effect.Effect<{ readonly status: "accepted" | Refusal }>;
  /**
   * Turns the hold into a sale. With `reclaim`, a payment that arrived after the hold ended takes
   * the goods if they remain. Returns null when they do not.
   */
  settle(
    payment: QuotePayment,
    options: { readonly reclaim: boolean },
  ): Effect.Effect<Quote | null>;
  /**
   * Statements that end the hold. They follow the write that closes the checkout in one batch, so
   * the first must require changes() = 1 and the rest must depend on what it did.
   */
  release(key: QuoteKey, now: number): readonly D1PreparedStatement[];
  /** Returns gift credit once per idempotencyKey. */
  refundGift(input: {
    readonly quoteId: string;
    readonly amount: number;
    readonly idempotencyKey: string;
  }): Effect.Effect<{ readonly status: string }>;
}

export type QuoteSources = Readonly<Record<string, QuoteSource>>;
