import type {
  CheckoutResult,
  CheckoutStatus,
  Confirmation,
  Offer,
  OfferTax,
  PaymentsOptions,
  Start,
} from "@repo/payments-contract/site";
import type { QuoteReference } from "@repo/quotes/reference";
import { defineSiteModule } from "pakshi";

export type {
  CheckoutResult,
  CheckoutStatus,
  Confirmation,
  Offer,
  OfferTax,
} from "@repo/payments-contract/site";
export type { QuoteReference } from "@repo/quotes/reference";

type Account = { readonly id: string };
type Rates = OfferTax["rates"];
type Offers<TaxClass = string> = Readonly<
  Record<string, Omit<Offer, "taxClass"> & { readonly taxClass: TaxClass }>
>;

interface Recipient {
  /** The signed-in visitor who gets access. Use `await site.auth.requireUser()`. */
  readonly recipient: Account;
}

interface Subscriber {
  /** The signed-in visitor who holds the pass. Use `await site.auth.requireUser()`. */
  readonly subscriber: Account;
  /** The first checkout ID of the pass to extend. Leave it out to sell a new pass. */
  readonly agreementId?: string | undefined;
}

type Buyer<Kind extends Offer["fulfilment"]["kind"]> = Kind extends "access"
  ? Recipient
  : Kind extends "pass"
    ? Subscriber
    : { readonly recipient?: never; readonly subscriber?: never };

type Selection<Catalogue extends Offers> = {
  [K in keyof Catalogue & string]: {
    readonly offer: K;
  } & Buyer<Catalogue[K]["fulfilment"]["kind"]>;
}[keyof Catalogue & string];

export type Purchase<Catalogue extends Offers> = Pick<
  Start,
  "idempotencyKey" | "presentation" | "contact"
> &
  Selection<Catalogue>;

/** Opens one resource to the buyer for good. Needs the Access module. */
export function personalAccess(resource: string) {
  return { kind: "access", resource } as const;
}

/** Opens every resource to the buyer for a number of calendar months. Needs Subscriptions. */
export function libraryPass(
  plan: string,
  periodMonths: number,
  resources: readonly [string, ...string[]],
) {
  return { kind: "pass", plan, periodMonths, resources } as const;
}

/** Records an order for the buyer to collect at this place. Needs the Orders module. */
export function collectAt(collection: string) {
  return { kind: "order", collection } as const;
}

export interface CheckoutSettings<
  Catalogue extends Offers<keyof TaxRates & string>,
  TaxRates extends Rates,
> {
  /**
   * Things the site sells at a price fixed in code. Sell anything with stock through Commerce.
   *
   * If you define them outside this call, end them with `as const`. Don't annotate them with a type
   * such as `Record<string, Offer>`. That hides which offer needs a `recipient`, so the compiler
   * stops checking it.
   */
  readonly offers?: Catalogue;
  /** The tax on offers. Commerce keeps its own rates. */
  readonly tax?: {
    /** Whether the offer amounts already include tax, or checkout adds it. */
    readonly mode: OfferTax["mode"];
    /** The rate in basis points for each tax class, so 2000 is 20%. */
    readonly rates: TaxRates;
  };
  /**
   * The modules that take payment, such as `["stripe"]`. Add each one to `modules` too. The first
   * takes new payments. Keep an earlier one after it until its last payment has been settled.
   * Local sites and previews use a test merchant instead.
   */
  readonly providers?: readonly string[];
  readonly returnPath?: string;
  readonly presentation?: PaymentsOptions["presentation"];
}

/** An offer's purchase key, or the quote that the buyer accepted. */
export type Purchased = { readonly idempotencyKey: string } | QuoteReference;

const keyOf = (purchase: Purchased) =>
  "source" in purchase
    ? { source: purchase.source, quoteId: purchase.id }
    : { idempotencyKey: purchase.idempotencyKey };

/**
 * Takes payment for offers defined here and for baskets from Commerce.
 *
 * Offers need `tax`. Without it, the compiler reports that a `taxClass` is not assignable to
 * `never`. A site without offers sells through `confirm`, and `start` accepts nothing.
 */
export function checkout<
  const Catalogue extends Offers<keyof TaxRates & string> = {},
  const TaxRates extends Rates = {},
>({
  offers,
  tax,
  providers = [],
  returnPath = "/",
  presentation = "hosted",
}: CheckoutSettings<Catalogue, TaxRates> = {}) {
  return defineSiteModule({
    id: "payments",
    runtime: "@pakshi/payments-runtime",
    options: {
      providers: [...providers],
      offers: offers ?? {},
      tax: tax ?? { mode: "inclusive", rates: {} },
      returnPath,
      presentation,
    },
    client: (connection) => ({
      /**
       * Sells an offer to the current visitor. Something to collect needs `contact`, unless their
       * account has a name. Without one it returns `incomplete`. The same key with other details
       * is a `conflict`, so cancel that purchase and start another to correct them.
       *
       * Jobs, events and staff actions have no visitor, so there it returns `forbidden`.
       */
      start(input: Purchase<Catalogue>) {
        const people: Partial<Recipient & Subscriber> = input;
        const { recipient, subscriber, agreementId } = people;
        const { offer, idempotencyKey, presentation: choice, contact } = input;
        return connection.invoke<CheckoutResult>("start", {
          offer,
          idempotencyKey,
          ...(choice && { presentation: choice }),
          ...(contact && { contact }),
          ...(recipient && { recipient: recipient.id }),
          ...(subscriber && { subscriber: subscriber.id }),
          ...(agreementId !== undefined && { agreementId }),
        });
      },
      /**
       * Reads a checkout that the current visitor opened, and `null` for anyone else's. Jobs,
       * events and staff actions have no visitor, so there it always returns `null`. In a
       * `checkout.paid` handler, use the `checkout` the handler receives. It is already paid.
       */
      status(checkoutId: string) {
        return connection.invoke<CheckoutStatus | null>("status", checkoutId);
      },
      /**
       * Finds the current visitor's checkout by its purchase key or quote. Without a visitor, as
       * in a job, event or staff action, it returns `null`.
       */
      recover(purchase: Purchased) {
        return connection.invoke<CheckoutStatus | null>("recover", keyOf(purchase));
      },
      /**
       * Stops the current visitor's unpaid checkout. Without a visitor, as in a job, event or
       * staff action, it returns `null` and stops nothing.
       */
      cancel(purchase: Purchased) {
        return connection.invoke<CheckoutStatus | null>("cancel", keyOf(purchase));
      },
      /** Sells a quote that the buyer accepted, such as `plan.quote` from Commerce. */
      confirm(quote: QuoteReference, options: Pick<Start, "presentation"> = {}) {
        return connection.invoke<Confirmation>("confirm", { ...keyOf(quote), ...options });
      },
    }),
  });
}
