import type {
  Problem,
  Collection,
  Fields,
  EventFields,
  EventEntry,
  Simplify,
  Value,
} from "@repo/module/site";

import type { RecordLists } from "../data/client-types.ts";
import type { Extension, SiteDefinition } from "../definition/site-definition.ts";
import type { AccountCreated, AccountOf, PersonInEvent } from "../features/accounts.ts";
import {
  paymentForOwner,
  subscriptionForOwner,
  type Payment,
  type PaymentOf,
  type Subscription,
  type SubscriptionOf,
} from "../features/payments.ts";
import type { Order, ParcelState, PublishedProduct, ReturnItem } from "../features/shop.ts";
import type { StockChange } from "../features/stock.ts";
import { ownName, recordCollections, type Scope } from "../scope.ts";

type ContentNames<D> = {
  [N in keyof D]: D[N] extends Collection<"content" | "single"> ? N : never;
}[keyof D];
type FormNames<D> = {
  [N in keyof D]: D[N] extends Collection<"form"> ? N : never;
}[keyof D];
type AccessChange<S extends SiteDefinition> = {
  readonly account: PersonInEvent<S>;
  readonly collection: keyof S["data"] & string;
  /** The ID of the entry, or "all". */
  readonly entryId: string;
};
interface ShopEvents<S extends SiteDefinition> {
  /** What visitors now see, once for each language that changed. */
  "product.published": { readonly product: PublishedProduct<S>; readonly language: string };
  /** The product as visitors last saw it in this language. */
  "product.unpublished": { readonly product: PublishedProduct<S>; readonly language: string };
  "stock.changed": StockChange;
  /** The buyer placed an order. Check order.payBy before shipping. */
  "order.placed": { readonly order: Order };
  /** The shop received the full amount, including cash collected by the courier. */
  "order.paid": { readonly order: Order };
  /** One parcel left the shop. Use orders.get with the order ID for tracking and buyer details. */
  "order.sent": {
    readonly orderId: string;
    readonly parcel: number;
    readonly items: readonly { readonly line: string; readonly quantity: number }[];
  };
  "order.ready": { readonly orderId: string };
  "order.collected": { readonly orderId: string };
  /** Staff undid an earlier step. */
  "order.reverted": {
    readonly orderId: string;
    readonly parcel: number;
    readonly from: "ready" | "sent" | "collected";
  };
  /** A report changed the state of this parcel. */
  "order.reported": {
    readonly orderId: string;
    readonly parcel: number;
    readonly state: ParcelState;
  };
  /** A buyer returned items, or the shop left them out or cancelled a parcel. */
  "order.returned": {
    readonly orderId: string;
    readonly from: "buyer" | "shelf" | "parcel";
    readonly parcel: number | null;
    readonly things: readonly ReturnItem[];
  };
  "order.cancelled": { readonly order: Order };
}
export type EventsOf<S extends SiteDefinition> = Simplify<
  {
    /** Staff published an entry, or its time came. */
    "content.published": {
      [N in ContentNames<S["data"]>]: {
        readonly collection: N;
        readonly entry: EventEntry<S["data"][N]>;
        readonly language: string;
        readonly first: boolean;
      };
    }[ContentNames<S["data"]>];
    "form.submitted": {
      [N in FormNames<S["data"]>]: {
        readonly collection: N;
        readonly record: EventEntry<S["data"][N]>;
      };
    }[FormNames<S["data"]>];
  } & (S["accounts"] extends object
    ? {
        /** Staff can invite somebody before they supply all required details. Check `needsDetails` first. */
        "account.created": AccountCreated<S>;
        /** They finished signing in for the first time, including all required details. */
        "account.joined": { readonly account: AccountOf<S> };
        /** A person is gone, also one without an account. Pakshi has already stopped their subscriptions and deleted the records that they owned. */
        "account.deleted": { readonly accountId: string };
        /** They could not open this before, and now they can. */
        "access.started": AccessChange<S>;
        /** No payment, subscription or gift opens it any more. */
        "access.ended": AccessChange<S> & {
          readonly reason: "refunded" | "not_renewed" | "payment_failed" | "removed" | "expired";
        };
      }
    : {}) &
    (S["payments"] extends object
      ? {
          /** Each settled payment, including free sales, shop orders, extension sales and renewals. Check `payment.source` and `payment.renewal` before welcoming a new buyer. */
          "payment.paid": {
            readonly payment: PaymentOf<S>;
            /** The records from your own `creates`. On a renewal, all lists are empty. */
            readonly created: RecordLists<S["data"]>;
          };
          /**
           * Each original payment in a refund decision. A free cancellation sends zero.
           * Use this to release a place even when the bank still owes the buyer money.
           */
          "refund.approved": {
            /** Shared by all parts of the decision. Null for money refunded outside a Pakshi approval. */
            readonly approval: string | null;
            /** This payment's share. `payment.refunded` is the total through this refund, excluding disputes. */
            readonly amount: PaymentOf<S>["amount"];
            /** A late or duplicate charge can go back without ever paying for the sale. */
            readonly payment: PaymentOf<S>;
            /** The records as they were. Reads don't find them any more. */
            readonly removed: RecordLists<S["data"]>;
          };
          /** The provider confirmed money returned for this approval. The buyer's bank can take longer to credit it. */
          "refund.succeeded": {
            /** The original decision, shared across payments and retries. */
            readonly approval: string;
            /** The provider operation. One dashboard refund can cover several approvals. */
            readonly reference: string;
            /** The sale on the original receipt, even when its credit paid for another plan. */
            readonly payment: PaymentOf<S>;
            /** The amount the provider returned for this approval. Concurrent refunds can exceed the approved total. */
            readonly amount: PaymentOf<S>["amount"];
            /** The provider's refund timestamp. Stripe reports creation time, which can precede confirmation. */
            readonly at: Date;
          };
          /** Each successful renewal also sends "payment.paid" with the same payment ID. */
          "subscription.renewed": {
            readonly subscription: SubscriptionOf<S>;
            readonly payment: PaymentOf<S> & {
              readonly renewal: true;
              readonly subscription: SubscriptionOf<S>;
            };
          };
          /** The first renewal attempt failed. Pakshi emails the buyer. For provider-managed renewals, the provider handles retries. */
          "subscription.payment_failed": {
            readonly subscription: SubscriptionOf<S>;
            readonly buyer: Payment["buyer"];
            readonly accountId: string | null;
          };
          /** It won't renew. What is paid for lasts until `paidUntil`. */
          "subscription.cancelled": {
            readonly subscription: SubscriptionOf<S>;
            readonly buyer: Payment["buyer"];
            readonly accountId: string | null;
          };
          /** It is over: cancelled and used up, not paid after 7 days, or at once when it was refunded or its record went. Not sent when another one took over. */
          "subscription.ended": {
            readonly subscription: SubscriptionOf<S>;
            readonly buyer: Payment["buyer"];
            readonly accountId: string | null;
            readonly removed: RecordLists<S["data"]>;
          };
        }
      : {}) &
    (S["shop"] extends object ? ShopEvents<S> : {}) &
    OwnEvents<S["events"]> &
    ExtensionEvents<S["extensions"]>
>;
/** Those in `events` of the definition. */
type OwnEvents<E> = E extends object
  ? { [K in keyof E]: E[K] extends Fields ? EventFields<E[K]> : never }
  : {};
type NoSuchEvent<E extends string> = E extends `payment.${string}`
  ? Problem<`There is no "${E}". Use payment.paid, refund.approved or refund.succeeded. If nobody pays, what it would create is gone by itself. A renewal sends subscription.renewed or subscription.payment_failed.`>
  : Problem<`There is no event "${E}". Pakshi sends content.published, form.submitted, account.created, account.joined, account.deleted, access.started, access.ended, payment.paid, refund.approved, refund.succeeded, subscription.renewed, subscription.payment_failed, subscription.cancelled, subscription.ended, product.published, product.unpublished, stock.changed, order.placed, order.paid, order.ready, order.sent, order.collected, order.reverted, order.reported, order.returned and order.cancelled. Name one of your own in events of defineSite.`>;
type HandlerWithoutName =
  Problem<'Give the handler a name, and put the function in run: site.on("payment.paid", { name: "Send the ticket", run: async (event) => { ... } }).'>;
/** The Runtime addresses these events to the extension that owns the data or sale. */
export const scopedEvents = {
  "content.published": "data",
  "form.submitted": "data",
  "access.started": "accounts",
  "access.ended": "accounts",
  "payment.paid": "payments",
  "refund.approved": "payments",
  "refund.succeeded": "payments",
  "subscription.renewed": "payments",
  "subscription.payment_failed": "payments",
  "subscription.cancelled": "payments",
  "subscription.ended": "payments",
} as const;
const siteEvents = {
  "account.created": "accounts",
  "account.joined": "accounts",
  "account.deleted": "accounts",
  "product.published": "shop",
  "product.unpublished": "shop",
  "stock.changed": "shop",
  "order.placed": "shop",
  "order.paid": "shop",
  "order.sent": "shop",
  "order.ready": "shop",
  "order.collected": "shop",
  "order.reverted": "shop",
  "order.reported": "shop",
  "order.returned": "shop",
  "order.cancelled": "shop",
} as const satisfies Record<keyof ShopEvents<SiteDefinition>, "shop"> &
  Record<`account.${string}`, "accounts">;
type NeedsFeature = typeof scopedEvents & typeof siteEvents;

const siteHandlerAdvice = <E extends string>(event: E) =>
  `own.on cannot receive "${event}". For site events, use site.on("${event}", ...) in src/handlers and call the extension there.` as const;

export function extensionEventAdvice({ definition, extension }: Scope, event: string) {
  const declared = definition.events ?? {};
  const emitted = Object.entries(declared).find(
    ([name, details]) => details.extension === extension && name.endsWith(`.${event}`),
  );
  if (emitted)
    return `The extension sends "${event}" to the site. Use site.on("${emitted[0]}", ...) in src/handlers.`;
  const feature = Object.entries(siteEvents).find(([name]) => name === event)?.[1];
  if ((feature && definition[feature]) || Object.hasOwn(declared, event))
    return siteHandlerAdvice(event);
  return `own.on cannot receive "${event}". Check the event name and the features enabled in defineSite.`;
}

export interface EventHandlers<Events, Names extends keyof NeedsFeature = keyof NeedsFeature> {
  /**
   * Call `site.on` at the top of a file in `src/handlers`. In an extension, call `own.on` in `setup`
   * for events about its own data and sales. Several handlers can hear one event. Give each a
   * `name` that staff will recognize if it fails. A failed handler runs again on its own with the
   * same `eventId`. Pass it as `once` to avoid doing the same work twice.
   */
  on<E extends (keyof Events & string) | Names | (string & {})>(
    event: E &
      (E extends keyof Events
        ? E
        : E extends Names
          ? Problem<`Turn on ${NeedsFeature[E]} in defineSite to get ${E}.`>
          : E extends keyof NeedsFeature
            ? Problem<ReturnType<typeof siteHandlerAdvice<E>>>
            : NoSuchEvent<E>),
    handler:
      | {
          /** What it does, such as "Send the ticket". */
          readonly name: string;
          readonly run: (
            event: Events[E & keyof Events] & { readonly eventId: string },
          ) => void | Promise<void>;
        }
      | ((event: never) => HandlerWithoutName),
  ): void;
}
type ScopedEvent = keyof typeof scopedEvents;
export type ExtensionHandlers<S extends SiteDefinition> = EventHandlers<
  Pick<EventsOf<S>, keyof EventsOf<S> & ScopedEvent>,
  ScopedEvent
>;

type ExtensionEvents<X> = Flatten<{
  [K in keyof X & string]: X[K] extends Extension<unknown, infer E>
    ? { [Name in keyof E & string as `${K}.${Name}`]: E[Name] }
    : {};
}>;
type Flatten<T> = {} extends T
  ? {}
  : (T[keyof T] extends infer U ? (U extends unknown ? (x: U) => void : never) : never) extends (
        x: infer R,
      ) => void
    ? R
    : {};

/** What a handler gets. */
export interface EventValues {
  readonly [name: string]: Value | Payment | Subscription;
}
/** Any event, with what its owner has to see in another way than the Runtime sent it. */
interface AnyEvent extends EventValues {
  readonly collection?: string;
  readonly payment?: Payment;
  readonly subscription?: Subscription;
  readonly created?: { readonly [collection: string]: Value };
  readonly removed?: { readonly [collection: string]: Value };
}

/** For an event of Pakshi: names the collections as their owner does, and fills in empty lists of records. */
export function eventForOwner(scope: Scope, event: AnyEvent): EventValues {
  const { collection, payment, subscription, created, removed } = event;
  return {
    ...event,
    ...(collection !== undefined && { collection: ownName(scope, collection) }),
    ...(payment && { payment: paymentForOwner(scope, payment) }),
    ...(subscription && { subscription: subscriptionForOwner(scope, subscription) }),
    ...(created && { created: recordLists(scope, created) }),
    ...(removed && { removed: recordLists(scope, removed) }),
  };
}

const recordLists = (scope: Scope, lists: { readonly [collection: string]: Value }) =>
  Object.fromEntries(
    recordCollections(scope).map(({ name, fullName }) => [name, lists[fullName] ?? []]),
  );
