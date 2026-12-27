import type {
  Problem,
  Collection,
  Fields,
  Read,
  ReadOne,
  Simplify,
  Value,
} from "@repo/module/site";

import type { RecordLists } from "../data/client-types.ts";
import type { Extension, SiteDefinition, Language } from "../definition/site-definition.ts";
import type { AccountCreated, AccountOf, PersonOf } from "../features/accounts.ts";
import {
  paymentForOwner,
  subscriptionForOwner,
  type Payment,
  type PaymentOf,
  type Subscription,
  type SubscriptionOf,
} from "../features/payments.ts";
import type { Order, ParcelState, ProductOf, ReturnItem } from "../features/shop.ts";
import type { StockChange } from "../features/stock.ts";
import { ownName, recordCollections, type Scope } from "../scope.ts";

type ContentNames<D> = {
  [N in keyof D]: D[N] extends Collection<"content" | "single", any, any, any> ? N : never;
}[keyof D];
type FormNames<D> = {
  [N in keyof D]: D[N] extends Collection<"form", any, any, any> ? N : never;
}[keyof D];
type AccessChange<S extends SiteDefinition> = {
  readonly account: PersonOf<S>;
  readonly collection: keyof S["data"] & string;
  /** The ID of the entry, or "all". */
  readonly entryId: string;
};
interface ShopEvents<S extends SiteDefinition> {
  /** What visitors now see, once for each language that changed. */
  "product.published": { readonly product: ProductOf<S>; readonly language: Language<S> };
  /** The product as visitors last saw it in this language. */
  "product.unpublished": { readonly product: ProductOf<S>; readonly language: Language<S> };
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
        readonly entry: ReadOne<S["data"][N], true, Language<S>>;
        readonly language: Language<S>;
        readonly first: boolean;
      };
    }[ContentNames<S["data"]>];
    "form.submitted": {
      [N in FormNames<S["data"]>]: {
        readonly collection: N;
        readonly record: ReadOne<S["data"][N], true, Language<S>>;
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
            /** The records from your own `creates`. On a renewal, all lists are empty. */ readonly created: RecordLists<
              S["data"],
              Language<S>
            >;
          };
          /**
           * Pakshi recorded a refund, even if the bank still has to send it. A cancelled free sale
           * sends it too, with zero and the cancelled records in `removed`. Disputes and mistaken
           * receipts do not count.
           */
          "payment.refunded": {
            /** This refund alone. `payment.refunded` is the total through this refund. */
            readonly amount: PaymentOf<S>["amount"];
            readonly payment: PaymentOf<S> & { readonly refunded: PaymentOf<S>["amount"] };
            /** The records as they were. Reads don't find them any more. */ readonly removed: RecordLists<
              S["data"],
              Language<S>
            >;
          };
          /** Each successful renewal also sends "payment.paid" with the same payment ID. */
          "subscription.renewed": {
            readonly subscription: SubscriptionOf<S>;
            readonly payment: PaymentOf<S> & {
              readonly renewal: true;
              readonly subscription: SubscriptionOf<S>;
            };
          };
          /** A renewal didn't go through. Pakshi has already emailed the buyer a link to change the card, and tries again for 7 days. */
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
            readonly removed: RecordLists<S["data"], Language<S>>;
          };
        }
      : {}) &
    (S["shop"] extends object ? ShopEvents<S> : {}) &
    OwnEvents<S["events"]> &
    ExtensionEvents<S["extensions"]>
>;
/** Those in `events` of the definition. */
type OwnEvents<E> = E extends object
  ? { [K in keyof E]: E[K] extends Fields ? Read<E[K], true> : never }
  : {};
export type NoSuchEvent<E extends string> = E extends `payment.${string}`
  ? Problem<`There is no "${E}". There are payment.paid and payment.refunded. If nobody pays, what it would create is gone by itself. A renewal sends subscription.renewed or subscription.payment_failed.`>
  : Problem<`There is no event "${E}". Pakshi sends content.published, form.submitted, account.created, account.joined, account.deleted, access.started, access.ended, payment.paid, payment.refunded, subscription.renewed, subscription.payment_failed, subscription.cancelled, subscription.ended, product.published, product.unpublished, stock.changed, order.placed, order.paid, order.ready, order.sent, order.collected, order.reverted, order.reported, order.returned and order.cancelled. Name one of your own in events of defineSite.`>;
export type HandlerWithoutName =
  Problem<'Give the handler a name, and put the function in run: site.on("payment.paid", { name: "Send the ticket", run: async (event) => { ... } }).'>;
/** The events that a feature brings, for the message when it is off. */
export type NeedsFeature = Record<keyof ShopEvents<SiteDefinition>, "shop"> & {
  "account.created": "accounts";
  "account.joined": "accounts";
  "account.deleted": "accounts";
  "access.started": "accounts";
  "access.ended": "accounts";
  "payment.paid": "payments";
  "payment.refunded": "payments";
  "subscription.renewed": "payments";
  "subscription.payment_failed": "payments";
  "subscription.cancelled": "payments";
  "subscription.ended": "payments";
};
type ExtensionEvents<X> = Flatten<{
  [K in keyof X & string]: X[K] extends Extension<any, infer E>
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
