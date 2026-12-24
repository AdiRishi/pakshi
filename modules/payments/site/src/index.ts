import type { Prepare } from "@repo/commerce-contract/site";
import type { CheckoutOperations } from "@repo/payments-contract/api";
import type {
  Confirm,
  Offer,
  OfferTax,
  PaymentsConfig,
  Recovery,
  Start,
} from "@repo/payments-contract/site";
import type { Connection } from "pakshi";

export type { CheckoutResult, CheckoutStatus, Confirmation } from "@repo/payments-contract/api";
export type { Offer, OfferTax, PaymentsConfig } from "@repo/payments-contract/site";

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

export type Purchase<Catalogue extends Offers> = Pick<Start, "idempotencyKey" | "presentation"> &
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
  readonly returnPath?: string;
  readonly presentation?: PaymentsConfig["presentation"];
}

/**
 * Takes payment for offers defined here and for baskets from Commerce.
 *
 * Offers need `tax`. Without it, the compiler reports that a `taxClass` is not assignable to
 * `never`. A site without offers sells through `prepare` and `confirm`, and `start` accepts nothing.
 */
export function checkout<
  const Catalogue extends Offers<keyof TaxRates & string> = {},
  const TaxRates extends Rates = {},
>({
  offers,
  tax,
  returnPath = "/",
  presentation = "hosted",
}: CheckoutSettings<Catalogue, TaxRates> = {}) {
  return {
    id: "payments" as const,
    offers: offers ?? {},
    tax: tax ?? { mode: "inclusive" as const, rates: {} },
    returnPath,
    presentation,
    client(connection: Connection) {
      return {
        /**
         * Sells an offer to the current visitor. Jobs, events and staff actions have no visitor, so
         * there it returns `forbidden`.
         */
        start(input: Purchase<Catalogue>) {
          const people: Partial<Recipient & Subscriber> = input;
          const { recipient, subscriber, agreementId } = people;
          const { offer, idempotencyKey, presentation: choice } = input;
          return connection.invoke<CheckoutOperations["start"]["result"]>("start", {
            offer,
            idempotencyKey,
            ...(choice && { presentation: choice }),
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
          return connection.invoke<CheckoutOperations["status"]["result"]>("status", checkoutId);
        },
        /**
         * Finds the current visitor's checkout by its purchase key or quote. Without a visitor, as
         * in a job, event or staff action, it returns `null`.
         */
        recover(input: Recovery) {
          return connection.invoke<CheckoutOperations["recover"]["result"]>("recover", input);
        },
        /**
         * Stops the current visitor's unpaid checkout. Without a visitor, as in a job, event or
         * staff action, it returns `null` and stops nothing.
         */
        cancel(input: Recovery) {
          return connection.invoke<CheckoutOperations["cancel"]["result"]>("cancel", input);
        },
        prepare(input: Prepare) {
          return connection.invoke<CheckoutOperations["prepare"]["result"]>("prepare", input);
        },
        confirm(input: Confirm) {
          return connection.invoke<CheckoutOperations["confirm"]["result"]>("confirm", input);
        },
      };
    },
  };
}
