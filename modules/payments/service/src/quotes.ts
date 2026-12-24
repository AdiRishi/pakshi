import type { Invocation, Statement } from "@pakshi/runtime";
import type { Quote } from "@repo/quotes";
import type { SQL } from "drizzle-orm";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export { accountContact, type Contact, type Quote, type QuoteLine } from "@repo/quotes";

export interface QuoteKey {
  readonly buyer: string;
  readonly quoteId: string;
}

export interface QuoteClaim extends QuoteKey {
  readonly customerId: string | null;
  readonly recipientId: string | null;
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

export interface QuoteRestock {
  readonly quoteId: string;
  readonly idempotencyKey: string;
  readonly reason: "refund" | "return";
  readonly lines: readonly { readonly variantId: string; readonly quantity: number }[];
}

/** A module that prices sales and holds the goods in them, such as Commerce. */
export interface QuoteSource {
  readonly review: (key: QuoteKey) => Effect.Effect<QuoteReview | null, Error>;
  /**
   * Holds the goods. The statements from `open` go after the hold in the same batch. `held` is
   * the condition, over the source's own tables, that this hold succeeded.
   */
  readonly accept: (
    claim: QuoteClaim,
    open: (held: SQL) => readonly Statement[],
  ) => Effect.Effect<
    {
      readonly status:
        | "accepted"
        | "invalid"
        | "missing"
        | "expired"
        | "changed"
        | "unavailable"
        | "conflict";
    },
    Error
  >;
  /**
   * Turns the hold into a sale. With `reclaim`, a payment that arrived after the hold ended takes
   * the goods if they remain. Returns null when they do not. It can repeat for the same checkout.
   */
  readonly settle: (
    payment: QuotePayment,
    options: { readonly reclaim: boolean },
  ) => Effect.Effect<Quote | null, Error>;
  /**
   * Statements that end the hold, for the batch that closes the checkout. Add `closed` to the
   * condition of each write. It is false if the buyer paid first.
   */
  readonly release: (key: QuoteKey, closed: SQL) => Effect.Effect<readonly Statement[], Error>;
  /**
   * Statements that delete a purchase which nobody paid for, for the batch that deletes its
   * checkout. Add `deleted` to the condition of each write. Until then, keep the purchase, because
   * a late payment can still settle it.
   */
  readonly forget: (key: QuoteKey, deleted: SQL) => readonly Statement[];
  /** Returns gift credit once per idempotencyKey. Fails until it has. */
  readonly refundGift: (input: {
    readonly quoteId: string;
    readonly amount: number;
    readonly idempotencyKey: string;
  }) => Effect.Effect<void, Error>;
  /**
   * Takes returned goods back into stock once per idempotencyKey. Fails until it has. Add the
   * statement from `Payments.stocked`, so that a sale can have them.
   */
  readonly restock: (input: QuoteRestock) => Effect.Effect<void, Error, Invocation>;
}

/**
 * How Payments reaches a source of quotes. The source lists `QuoteSource("commerce")` in
 * `provides`, with its own module's name. Each checkout saves that name.
 */
export const QuoteSource = (module: string) =>
  Context.Service<QuoteSource>(`${module}/QuoteSource`);
