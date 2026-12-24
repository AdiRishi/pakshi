import type { QuoteClaim, QuoteSource } from "@pakshi/payment-service";
import type { Passes } from "@pakshi/subscription-service";
import type {
  Attempt,
  CheckoutResult,
  Confirmation,
  Offer,
  OfferTax,
  PurchaseKey,
  Terms,
} from "@repo/payments-contract";
import { Contact, type Quote } from "@repo/quotes";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Checkouts } from "./checkouts.js";
import { offerQuotes, sameSelection, type Selection } from "./offers.js";
import type { openPayments } from "./payments.js";

export interface CheckoutOptions {
  readonly checkouts: Checkouts;
  readonly payments: ReturnType<typeof openPayments>;
  readonly source: (module: string) => QuoteSource | null;
  readonly passes: Passes["Service"] | null;
  readonly returnUrl: string;
  readonly presentation: Terms["presentation"];
  readonly offers: Readonly<Record<string, Offer>>;
  readonly tax: OfferTax;
}

interface Choice {
  readonly presentation?: Terms["presentation"] | undefined;
}
export interface StartCheckout extends PurchaseKey, Selection, Choice {
  readonly customerId: string | null;
  /** From the buyer's account, for a purchase without contact details of its own. */
  readonly account: Contact | null;
}
export interface ConfirmQuote extends QuoteClaim, Choice {
  readonly source: string;
}
export type CheckoutKey = PurchaseKey | Pick<ConfirmQuote, "source" | "buyer" | "quoteId">;

function storedKey(key: CheckoutKey): PurchaseKey {
  const { buyer } = key;
  const idempotencyKey =
    "quoteId" in key ? `quote:${key.source}:${key.quoteId}` : "offer:" + key.idempotencyKey;
  return { buyer, idempotencyKey };
}

const isContact = Schema.is(Contact);
/** Staff can't hand over goods without knowing whose they are, and Orders refuses such a sale. */
const isAddressed = ({ delivery, contact }: Quote) => delivery === null || isContact(contact);

export function openCheckout({
  checkouts,
  payments,
  source,
  passes,
  returnUrl,
  presentation,
  offers,
  tax,
}: CheckoutOptions) {
  const quoteOffer = offerQuotes({ offers, tax, passes });
  const saved = (key: PurchaseKey) => checkouts.byKey(key);

  /** Sells an offer that the site defines in code. */
  const start = Effect.fnUntraced(function* ({
    customerId,
    account,
    presentation: requested,
    ...input
  }: StartCheckout) {
    const key = storedKey(input);
    let row = yield* saved(key);
    let fresh: Attempt | null = null;
    if (!row) {
      const now = yield* Clock.currentTimeMillis;
      const contact = input.contact ?? account;
      if (!contact) return { status: "incomplete" } satisfies CheckoutResult;
      const quote = yield* quoteOffer(input, contact, now);
      if (!quote) return { status: "invalid" } satisfies CheckoutResult;
      if (!isAddressed(quote)) return { status: "incomplete" } satisfies CheckoutResult;
      const choice = requested ?? presentation;
      const terms = { source: null, quote, customerId, presentation: choice, returnUrl };
      if (!sameSelection(input, terms)) return { status: "invalid" } satisfies CheckoutResult;
      fresh = payments.attempt(key, terms, now);
      if (!fresh) return { status: "unsupported" } satisfies CheckoutResult;
      yield* checkouts.reserve(fresh);
      row = yield* saved(key);
    }
    if (
      !row ||
      !sameSelection(input, row.terms) ||
      (requested !== undefined && requested !== row.terms.presentation)
    )
      return { status: "conflict" } satisfies CheckoutResult;
    return yield* payments.resume(row, fresh);
  });

  /** Sells a quote that one of the sources priced. */
  const confirm = Effect.fnUntraced(function* ({
    source: name,
    presentation: requested,
    ...claim
  }: ConfirmQuote) {
    const { buyer, quoteId, customerId, recipientId } = claim;
    const key = storedKey({ source: name, buyer, quoteId });
    let row = yield* saved(key);
    let fresh: Attempt | null = null;
    if (!row) {
      const from = source(name);
      if (!from) return { status: "blocked", reason: "unavailable" } satisfies Confirmation;
      const review = yield* from.review(claim);
      if (!review) return { status: "blocked", reason: "missing" } satisfies Confirmation;
      const { terms: quote, customerId: owner } = review;
      if (owner !== customerId || quote.recipientId !== recipientId)
        return { status: "blocked", reason: "changed" } satisfies Confirmation;
      if (!isAddressed(quote)) return { status: "incomplete" } satisfies Confirmation;
      const choice = requested ?? presentation;
      const terms = { source: name, quote, customerId: owner, presentation: choice, returnUrl };
      fresh = payments.attempt(key, terms, yield* Clock.currentTimeMillis);
      if (!fresh) return { status: "unsupported" } satisfies Confirmation;
      const { status } = yield* from.accept(claim, yield* checkouts.reservation(fresh));
      if (status !== "accepted")
        return { status: "blocked", reason: status } satisfies Confirmation;
      row = yield* saved(key);
    }
    if (
      !row ||
      (requested !== undefined && requested !== row.terms.presentation) ||
      customerId !== row.terms.customerId ||
      recipientId !== row.terms.quote.recipientId
    )
      return { status: "conflict" } satisfies Confirmation;
    return yield* payments.resume(row, fresh);
  });

  const recover = Effect.fnUntraced(function* (key: CheckoutKey) {
    const row = yield* saved(storedKey(key));
    return row && (yield* payments.resume(row, null));
  });

  /** Stops an unpaid checkout and frees its goods. A payment that got there first still completes. */
  const cancel = Effect.fnUntraced(function* (key: CheckoutKey) {
    const row = yield* saved(storedKey(key));
    return row && (yield* payments.cancel(row));
  });

  return { start, confirm, recover, cancel };
}
