import type {
  Address,
  OnPage,
  Read,
  Snapshot,
  Simplify,
  Fields,
  Money,
  ImageValue,
  RichTextValue,
  Say,
  Unavailable,
  Wrong,
} from "@repo/module/site";
import { toldOf } from "@repo/shop/returns";

import type { CallResult } from "../calling/calls.ts";
import { type Context, currentContext, noteHeadOf } from "../calling/context.ts";
import { leadOn } from "../calling/redirect.ts";
import { encodeFilter, encodeMoney } from "../data/encode.ts";
import { everything, listingOf, type PageOptions, showPage } from "../data/pages.ts";
import type { Everything, Flag, InLanguage, ListOptions, Page, Paged } from "../data/reads.ts";
import type { SiteDefinition, Language } from "../definition/site-definition.ts";
import { leadTo } from "../page/go.ts";
import type { Go } from "../page/types.ts";
import { languageOf, type Scope } from "../scope.ts";
import { type BusinessBilling, readBilling, wireBilling } from "./billing.ts";
import type { Calls, Method } from "./commerce-calls.ts";
import { deliveryClient, type Delivery } from "./delivery.ts";
import { draftsClient, type Drafts } from "./drafts.ts";
import { pricingClient, type Markets, type Pricing } from "./pricing.ts";
import { stockClient, type Stock } from "./stock.ts";
import { taxClient, type Taxes } from "./taxes.ts";

export type ProductFields<S extends SiteDefinition> = S["shop"] extends {
  fields: infer F extends Fields;
}
  ? F
  : {};
type OnShopPage<S extends SiteDefinition> = S["shop"] extends { path: string } ? OnPage : unknown;
export interface ProductBase {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly description: RichTextValue;
  readonly images: readonly ImageValue[];
  /** Those that staff chose on its page. It is also in every category that one of them is inside of. */
  readonly categories: readonly CategoryName[];
  /** What staff wrote, such as ["linen", "summer"]. */
  readonly tags: readonly string[];
  /** The lowest price of its variants. */
  readonly from: Money;
  /** Such as [{ name: "Size", values: ["S", "M"] }]. Empty when there is one variant. */
  readonly options: readonly { readonly name: string; readonly values: readonly string[] }[];
  readonly variants: readonly Variant[];
}
export interface CategoryName {
  /** Names it in an address, and in `products.list({ category })`. It never has a slash. */
  readonly slug: string;
  readonly title: string;
}
export interface Category extends CategoryName {
  /** The `slug` of the category that it is inside of, or `null`. */
  readonly parent: string | null;
  readonly image: ImageValue | null;
  readonly description: string | null;
}
export interface Variant {
  readonly id: string;
  readonly sku: string | null;
  /** Such as { Size: "S" }. */
  readonly options: { readonly [name: string]: string };
  readonly price: Money;
  /** The price before a sale, or `null`. */
  readonly was: Money | null;
  /**
   * What its maker prints on it or suggests, such as the MRP in India, or `null`. It says nothing about
   * what this shop asked before, so a page doesn't call it that.
   */
  readonly recommended: Money | null;
  /** The picture of just this one, such as the red jumper, or `null`. */
  readonly image: ImageValue | null;
  /** Includes goods the shop lets buyers order before they arrive. */
  readonly inStock: boolean;
  /** False until the shop has a count for each component. */
  readonly isCounted: boolean;
  /** Show this expected stock day beside the size. YYYY-MM-DD, or null for no wait. */
  readonly comesOn: string | null;
}
export interface CartEdit<L> extends InLanguage<L> {
  /** Pass the revision on display to reject stale edits with a "condition" refusal. */
  readonly revision?: string;
}

export interface Cart {
  readonly revision: string;
  readonly market: string;
  readonly lines: readonly {
    readonly id: string;
    readonly variantId: string;
    readonly title: string;
    readonly options: { readonly [name: string]: string };
    readonly image: ImageValue | null;
    readonly quantity: number;
    readonly total: Money;
    readonly note: string | null;
    /** When the shop expects the last piece. Show this day to the buyer. */
    readonly comesOn: string | null;
  }[];
  /** The number of things in it. */
  readonly count: number;
  readonly discount: { readonly code: string; readonly amount: Money } | null;
  /** What to tell the buyer about stock and their discount code, in the language of the cart. */
  readonly problems: readonly string[];
  /** For what can be bought now, without delivery, which the buyer chooses at checkout. */
  readonly total: Money;
}

type Receipt = NonNullable<Calls["shop.orders.get"]["output"]>;
type ReceiptLine = Receipt["lines"][number];
interface OrderLine extends ReceiptLine {
  /** The price of one piece before discounts, as it was ordered. */
  readonly price: ReceiptLine["price"];
  /** As it was ordered. */
  readonly quantity: ReceiptLine["quantity"];
  /** How many the shop left out, or never sent because the order was cancelled. */
  readonly cancelled: ReceiptLine["cancelled"];
  /** How many are on their way, or with the buyer. What came back with a parcel isn't in it. */
  readonly sent: ReceiptLine["sent"];
  /** How many of these came back. */
  readonly returned: ReceiptLine["returned"];
  /** Pieces waiting for an incoming delivery, including late ones. */
  readonly waiting: ReceiptLine["waiting"];
  /** How many of those pieces are overdue on the shop's calendar. */
  readonly late: ReceiptLine["late"];
  /** Pieces with no delivery scheduled. */
  readonly missing: ReceiptLine["missing"];
  /** Expected day for the remaining waiting pieces, or null if none have a current date. */
  readonly comesOn: ReceiptLine["comesOn"];
  /** What the buyer paid for all of them, after the discount. */
  readonly total: ReceiptLine["total"];
}

type ReceiptParcel = Receipt["parcels"][number];
type ReceiptPieces = Receipt["toCome"][number];
type ReceiptReturns = NonNullable<Receipt["returnRequests"]>;
type ReceiptReturn = ReceiptReturns["requests"][number];

/** Some pieces of a line. */
interface PiecesOf extends ReceiptPieces {
  /** The `id` of the line. */
  readonly line: ReceiptPieces["line"];
}
interface Parcel {
  /** Its place among the parcels of the order, from 1. */
  readonly number: number;
  readonly things: readonly PiecesOf[];
  /** Its number at the courier, or `null` if staff typed none. */
  readonly tracking: string | null;
  /** Where the buyer can follow it, or `null`. */
  readonly trackingUrl: string | null;
  readonly courier: string | null;
  /** Accepted updates in the order they reached the shop. */
  readonly history: ReceiptParcel["history"];
  readonly sentAt: Date;
  readonly state: ParcelState;
  /** When somebody said that of it, such as the day on which it arrived. `null` for one that was only sent. */
  readonly reportedAt: Date | null;
}
/** Anyone with the order's link sees these fields. */
interface SharedOrderDetails {
  readonly id: string;
  /** The buyer sees a number such as "1042". After a restore it includes a series prefix. Use `id` for integrations. */
  readonly number: string;
  /**
   * The page of the order, for its buyer. Whoever has this address sees the order, so send it to nobody
   * else, as in a message by WhatsApp.
   */
  readonly url: string;
  /**
   * `unpaid` means payment is on its way or staff recorded money that never arrived.
   * A `placed` order can ship and the buyer pays at the door.
   * With `not_delivered`, nothing is left to send and a parcel is back or lost. Staff decide what happens.
   */
  readonly status: Receipt["status"];
  readonly lines: readonly Simplify<OrderLine>[];
  readonly discount: Receipt["discount"];
  readonly delivery: Money;
  /** For the way to pay, such as cash at the door. */
  readonly fee: Money | null;
  readonly total: Money;
  /** Where it goes, or `null` if the buyer collects it. */
  readonly address: Omit<Address, "name" | "phone"> | null;
  /** `cash`: the buyer pays at the door, if staff have switched that on in Studio. */
  readonly payBy: Receipt["payBy"];
  /** What they still have to pay there, or `null` if they pay online or the order is cancelled. */
  readonly due: Money | null;
  /** When the buyer placed the order, even if they paid later. */
  readonly createdAt: Date;
}
/** An order for the business or the buyer's account. */
export interface Order extends SharedOrderDetails {
  readonly buyer: { readonly name: string; readonly email: string; readonly phone: string | null };
  readonly accountId: string | null;
  /** Those that have left, the first one first. An order can leave in several. */
  readonly parcels: readonly Parcel[];
}
interface OpenedParcel extends Parcel {
  /** Outstanding cash for this parcel, or null if there is nothing to collect. */
  readonly due: Money | null;
  /** Whether staff still have to decide what happens to a returned or lost parcel. */
  readonly isUndecided: boolean;
}
interface ReturnRequest extends Omit<ReceiptReturn, "state"> {
  /** `closed` ended after some items arrived. `declined` ended before any did. */
  readonly state: ReceiptReturn["state"] | "closed";
  /** Whether the shop takes `deduction` off the refund. */
  readonly deducts: boolean;
}
interface ReturnRequests extends Omit<ReceiptReturns, "requests"> {
  readonly requests: readonly ReturnRequest[];
}
/**
 * An order as its page shows it, to whoever has the address. It has no email address and no account. For
 * those, `site.system.shop.orders.get` takes its `id`.
 */
export interface OpenedOrder extends SharedOrderDetails {
  /** Latest proposal on the private page. Amounts are in minor units. The deadline is in milliseconds since 1970. */
  readonly edit: Receipt["edit"];
  /** Private address of the built-in review page while a decision is pending. */
  readonly editUrl: string | null;
  /** Current eligibility and previous requests, only on a private order. */
  readonly returnRequests?: ReturnRequests;
  /** The amount collected, before refunds. */
  readonly paid: Money;
  /** The agreed first instalment, or null for full payment. */
  readonly deposit: Money | null;
  /** Outstanding online or at the door. Cancelled orders have no balance. */
  readonly due: Money | null;
  /** Included in due. Never offer another payment while this is positive. */
  readonly checking: Money;
  /** POST an empty form here to check a pending payment and return to the order. */
  readonly checkUrl: string | null;
  /** Do not offer payment while this order is on hold. */
  readonly held: boolean;
  /** Excess paid after a price reduction. */
  readonly credit: Money;
  /** The provider declined the latest attempt and the buyer can retry. */
  readonly declined: boolean;
  /** Tax included in the order total, before credits. */
  readonly tax: Money | null;
  /** Money held back by the bank. */
  readonly disputed: Money;
  /** Paid less confirmed refunds and disputes. A pending refund still counts here. */
  readonly retained: Money;
  /** Confirmed payments only. Each cash receipt identifies its parcel. */
  readonly receipts: Receipt["receipts"];
  /** A positive difference costs extra. Only the buyer gets a link to the other order. */
  readonly exchanges: Receipt["exchanges"];
  /** Archived invoices and credits. Empty when the link no longer shows buyer details. */
  readonly documents: Receipt["documents"];
  /**
   * What matters now, for the heading of the page. `placed`: the buyer pays at the door, and nothing has
   * left yet. `not_arrived`: a parcel was refused, or is back or
   * lost, and nothing else is on its way. `again`: that was so, and what was in it is sent once more.
   * `nothing`: all of the money went back, or nothing is left of the order.
   */
  readonly news: Receipt["news"];
  /** What still has to leave the shop. */
  readonly toCome: readonly PiecesOf[];
  /** Those that the buyer has or waits for come first, and then those that didn't arrive. */
  readonly parcels: readonly OpenedParcel[];
  /** `null` once `leftOut` says so. */
  readonly buyerName: string | null;
  /**
   * The name, the address and the tracking are there until 30 days after the last of the order was sent
   * or arrived, or it was collected or cancelled. Then this isn't `null`, and `signInUrl` is where its
   * buyer signs in to see all of it. That is `null` on a site without accounts.
   */
  readonly leftOut: Receipt["leftOut"];
  /**
   * What the buyer still has to pay, and where. `null` if that is nothing, and also while the money is on
   * its way. The `status` is `"unpaid"` then.
   */
  readonly toPay: Receipt["toPay"];
  /** What the buyer has back. */
  readonly refunded: Money;
  /** What is on its way back to them. */
  readonly goingBack: Money;
  /** Where they come for it and when, as staff wrote it, or `null` if it is sent to them. */
  readonly collect: Receipt["collect"];
}
/** What a buyer types or chooses at the checkout. What is missing stays as it is known. */
export interface CheckoutTyped {
  /** The name for the parcel if somebody else receives it. */
  readonly recipient?: string | null;
  /** Use the number names from checkout.open for the billing country. Pass null for personal billing. */
  readonly billing?: BusinessBilling | null;
  readonly email?: string | null;
  readonly name?: string | null;
  readonly phone?: string | null;
  /** Such as "GB". */
  readonly country?: string | null;
  readonly line1?: string | null;
  readonly line2?: string | null;
  readonly city?: string | null;
  readonly region?: string | null;
  readonly postcode?: string | null;
  /** The `id` of a way of delivery. */
  readonly delivery?: string | null;
  /** For cash on delivery, submit the mark from the cash quote. */
  readonly payBy?: "online" | "cash" | null;
}
interface Choice {
  readonly value: string;
  readonly label: string;
}
type CheckoutData = Extract<
  Calls["shop.open_checkout"]["output"],
  { readonly deliveries: unknown }
>;
type DeliveryQuote = CheckoutData["deliveries"][number];

export type CheckoutChoice = CheckoutTyped & {
  /** The quote the buyer submitted. Pass it back after a price or availability change. */
  readonly previousSeen?: string;
  /** Ask for the address fields and identifier names for this billing country, independent of delivery. */
  readonly billingCountry?: string;
};

/** What a checkout shows for what the buyer has chosen so far. */
export interface OpenedCheckout {
  /** Company fields for the requested, saved or delivery country. Null when the shop issues no invoices. */
  readonly billing: CheckoutData["billing"];
  /** What can be bought now. Empty if everything is sold out or gone. */
  readonly lines: readonly {
    readonly title: string;
    readonly options: { readonly [name: string]: string };
    readonly image: ImageValue | null;
    readonly quantity: number;
    /** How many pieces need an incoming delivery. */
    readonly waiting: number;
    /** Expected day for the last of those pieces, in YYYY-MM-DD format. */
    readonly comesOn: string | null;
    readonly note: string | null;
    /** Before the discount. */
    readonly total: Money;
  }[];
  /** What isn't as the buyer left it in the cart, each as a sentence. */
  readonly changes: readonly string[];
  /** Ask the buyer to accept the current quote before placing this order. */
  readonly requiresAcceptance: boolean;
  readonly discount: { readonly code: string; readonly amount: Money } | null;
  readonly codeProblem: string | null;
  /** Where the shop delivers. */
  readonly countries: readonly Choice[];
  /** The one that is chosen, or where the visitor probably is. */
  readonly country: string;
  /** The parts of an address there, in the order of the post. */
  readonly address: readonly {
    readonly name: "line1" | "line2" | "city" | "region" | "postcode";
    readonly label: string;
    readonly required: boolean;
    /** What is wrong with what `open` got, such as a postcode with a typing mistake. */
    readonly problem: string | null;
    /** It shares its row with the one beside it. */
    readonly isShort: boolean;
    readonly autoComplete: string;
    readonly inputMode: "text" | "numeric";
    /** The states of the country. Empty for a part that people write themselves. */
    readonly choices: readonly Choice[];
  }[];
  /** Whether nothing arrives there without a phone number. */
  readonly phoneRequired: boolean;
  /** Whether the shop accepts online payment. */
  readonly online: boolean;
  /** The ways in which it can reach the buyer. */
  readonly deliveries: readonly {
    readonly id: string;
    readonly name: string;
    readonly help: string;
    /** The buyer comes for it, so nobody needs their address. */
    readonly collects: boolean;
    readonly price: Money;
    /** Included in the total. Null if no tax applies. */
    readonly tax: Money | null;
    /** In cart order, followed by delivery. Each component gives its gross basis and rate in parts per million. */
    readonly taxLines: DeliveryQuote["taxLines"];
    /** What the whole order costs with this delivery. */
    readonly total: Money;
    /** For split online payment, collect the deposit now and the balance later. Both are null for full payment. */
    readonly deposit: Money | null;
    readonly balance: Money | null;
    /** Give it to `place` with the order, so that nobody pays a total that they haven't read. */
    readonly seen: string;
    /** Paying in cash on delivery, or null when unavailable. */
    readonly cash: {
      readonly fee: Money;
      /** What the shop leaves off so that nobody needs small change. */
      readonly rounding: Money;
      readonly tax: Money | null;
      /** After cash rounding, with the fee last when charged. */
      readonly taxLines: DeliveryQuote["taxLines"];
      readonly total: Money;
      readonly seen: string;
    } | null;
  }[];
  /** The `id` of the chosen one, or `null` if there is none. */
  readonly deliveryId: string | null;
  readonly payBy: "online" | "cash" | null;
  /**
   * Why nobody brings it to the buyer. Show it also if `deliveries` has a way to collect it. Some things
   * aren't taken there, the order is too heavy or costs too much for whatever goes there, the buyer first
   * has to say their state or their postcode, or nothing goes to this address, or to this country.
   */
  readonly noDelivery:
    | "not_taken"
    | "too_much"
    | "say_where"
    | "not_there"
    | "not_in_country"
    | null;
  /** Show this message instead of the delivery reason when a required tax rate is missing. */
  readonly taxProblem: string | null;
  /** Localised delivery explanation, including tax or courier problems. Show it even if pickup is available. */
  readonly noDeliveryMessage: string | null;
  readonly carrierProblem: string | null;
  /** The names of the things that keep it from being brought, for `"not_taken"`. */
  readonly notTaken: readonly string[];
  /** Pakshi's page for the same order. Link to it for browsers without JavaScript. */
  readonly pakshiPage: string;
  /** Saved contact, delivery and business details. Personal purchases have null billing. */
  readonly typed: Omit<CheckoutData["typed"], "billing"> & {
    readonly billing: BusinessBilling | null;
  };
}
export type ProductOf<S extends SiteDefinition, Whole extends boolean> = Simplify<
  ProductBase & OnShopPage<S> & Read<ProductFields<S>, false, Whole>
>;
export type PublishedProduct<S extends SiteDefinition> = Simplify<
  ProductBase & OnShopPage<S> & Snapshot<ProductFields<S>, false>
>;
/** Which products. */
interface Among {
  /**
   * The `slug` of a category, which also has the products of those inside of it. The ones that staff
   * put first come first.
   */
  category?: string;
  search?: string;
  /** Capital letters make no difference. */
  tag?: string;
  /** Only products with a variant that has all of these, as in `{ Size: "M", Colour: "Moss" }`. */
  options?: { readonly [name: string]: string };
  /** Only products with something left. With `options`, that very variant has to be there. */
  inStock?: boolean;
}
/** What `site.shop` and `site.system.shop` both have. */
interface Goods<S extends SiteDefinition> {
  /** Markets served by this shop. The initial selection is "default". */
  markets(): Promise<Markets>;
  readonly products: {
    get(
      which: { readonly slug: string } | { readonly id: string },
      options?: InLanguage<Language<S>>,
    ): Promise<ProductOf<S, true> | null>;
    /** One page of them, at most `limit`, the newest first. */
    list<const O>(
      options: ListOptions<O, Paged<O> & Among & InLanguage<Language<S>>>,
    ): Promise<Page<ProductOf<S, false>, Flag<O, "total">>>;
    /** All of them: `await` it for a list of up to 1,000, or loop with `for await`. */
    all(options?: InLanguage<Language<S>> & Among): Everything<ProductOf<S, false>>;
  };
  /** All of them for a menu. Each is followed by those that are inside of it, whose `parent` is its slug. */
  categories(options?: InLanguage<Language<S>>): Promise<readonly Category[]>;
}
/**
 * Which orders. One that is packed and not sent is "paid". What still has to be sent is in those that are
 * "paid", "placed" or "part_sent".
 */
export interface WithStatus {
  status?: Order["status"];
}
export type SendOptions = {
  /** Check explicit items against the latest printed slip, as for a send without items. */
  checkSlip?: boolean;
  /** The order revision returned by packing when the parcel was reviewed. */
  revision?: number;
  /** The number of the parcel, or the link to follow it. */
  tracking?: string;
} & (
  | { items?: never; once?: string }
  | {
      /** `line` is the `id` of a line of the order, and not of a variant. */
      items: readonly { readonly line: string; readonly quantity: number; readonly of?: number }[];
      /**
       * Names this parcel in its order, as in `once: shipment.id`. A handler that runs again sends it a
       * single time. The same name with other `items` is refused as "condition".
       */
      once: string;
    }
);
/**
 * What became of a parcel. `refused`: the buyer didn't take it, and the courier may try again. `back`: it
 * is in the shop again. `sent` takes an earlier report away.
 */
export type ParcelState = ReceiptParcel["state"];
export interface ParcelReport {
  state: ParcelState;
  /** Use the same courier account and event ID when a notification arrives again. */
  source?: { readonly account: string; readonly event: string };
  /** Its `number` in the order. Without it, the order must have only one that has left. */
  parcel?: number;
  /**
   * When it happened, as the courier says it. Pass it, because couriers send late and in any order: a
   * report that is older than the last one changes nothing.
   */
  at?: Date;
  /**
   * Of one that is back, what nobody can sell any more. `line` is the `id` of a line of the order. Without
   * it, staff look into the parcel first, and nothing of it goes on sale.
   */
  unfit?: readonly { readonly line: string; readonly quantity: number }[];
}
export interface ReturnItem {
  /** The ID of the order line. */
  readonly line: string;
  readonly quantity: number;
  /** Whether the shop can sell these again. */
  readonly restock: boolean;
}

export interface TakeBack {
  /** A unique name for this return across the shop. Use it again on retry. */
  readonly once: string;
  /** Use "shelf" to leave out something that has yet to ship. */
  readonly from: "buyer" | "shelf";
  readonly things: readonly ReturnItem[];
  /** Omit this to leave the buyer's payment alone. */
  readonly refund?: Money;
}

type CancelParcel = Pick<TakeBack, "once" | "refund"> & { readonly parcel: number };

/** For the business. */
export interface ShopSystem<S extends SiteDefinition> extends Goods<S> {
  /**
   * Whether buyers can buy each variant of up to 100 products now, and what stops them: it isn't
   * published, it has no price in a market, or its stock. A published product isn't always for sale.
   */
  availability(options: {
    readonly products: readonly string[];
  }): Promise<Calls["catalogue.availability"]["output"]>;
  readonly pricing: Pricing;
  readonly delivery: Delivery;
  readonly taxes: Taxes;
  readonly stock: Stock;
  readonly drafts: Drafts;
  readonly sales: {
    /**
     * Count each order with receipts once. Times are milliseconds, from inclusive and until
     * exclusive. The default is the shop currency. Filter by customer ID or order ID.
     * Retained is receipts less confirmed refunds and disputes. Outstanding refunds stay separate.
     * Tax follows issued invoices less credits. Recent payouts use the bank currency and payout date.
     */
    readonly summary: Method<"shop.sales">;
    /** Ascending interval starts in milliseconds. An order can have receipts in several intervals. */
    readonly overTime: Method<"shop.sales_over_time">;
    /** The current order details and the activity in this period, up to 10,000 orders. */
    readonly exportOrders: Method<"shop.export_orders">;
    /** One CSV row per interval, without personal details. */
    readonly exportSales: Method<"shop.export_sales">;
  };
  readonly orders: {
    /** Online deposit in basis points. Null means the whole price is due at checkout. */
    depositRate(): Promise<number | null>;
    /** Pass the rate you reviewed in from. Existing orders keep their agreed terms. */
    readonly setDepositRate: Method<"ways_to_pay.save_deposit">;
    /** Find the original parcel or follow an exchange in either direction. */
    readonly claims: Method<"orders.claims">;
    /** Confirm the street and queue a lost or returned parcel for a new handover. */
    readonly replace: Method<"orders.replace">;
    /** Available sizes and other variants for each line of an inspection. */
    readonly exchangeChoices: Method<"orders.exchange_choices">;
    /** Check the price difference and any refunds before confirming. */
    readonly reviewExchange: Method<"orders.review_exchange">;
    /** Create a linked order. Repeat with the same once and review after a lost reply. */
    readonly exchange: Method<"orders.exchange">;
    /** Quote changes and additions together in minor units. Zero removes a line. */
    readonly reviewEdit: Method<"orders.review_edit">;
    /** Send the reviewed proposal or record direct agreement. */
    readonly submitEdit: Method<"orders.submit_edit">;
    /** Withdraw the proposal or record direct agreement after sending it. */
    readonly decideEdit: Method<"orders.decide_edit">;
    /** Editable lines, saved changes and proposals with the most recent proposal first. */
    readonly revisions: Method<"orders.revisions">;
    /** Review another variant before changing an outstanding line. Positive units release stock. */
    readonly reviewRevision: Method<"orders.review_revision">;
    /** Submit the same revision and review token. Confirm buyer approval for changed terms. */
    readonly applyRevision: Method<"orders.apply_revision">;
    /** Record a return request for a buyer who contacted the shop. */
    readonly requestReturn: Method<"orders.request_return">;
    /** Approve a pending request with instructions or decline it. Close an approved one if its items are not coming back. */
    readonly decideReturn: Method<"orders.decide_return">;
    /** Receive the returned units and record which can go back on sale. */
    readonly inspectReturn: Method<"orders.inspect_return">;
    /** Review the credit and the amount returning to each original payment. */
    readonly reviewRefund: Method<"orders.review_refund">;
    /** Reserve all reviewed parts once. Reuse once and seen after a lost reply. */
    readonly approveRefund: Method<"orders.approve_refund">;
    /** Read the credit and the status of each part of the refund. */
    readonly refunds: Method<"orders.refunds">;
    /** Look up a pending part without asking the provider to send it again. */
    readonly checkRefund: Method<"orders.check_refund">;
    /** Retry only a refused part. */
    readonly retryRefund: Method<"orders.retry_refund">;

    /** Staff orders with payment and parcel progress. Use show: "to_send" for outstanding dispatches. */
    readonly queue: Method<"orders.list">;
    /** The ten most recent orders of a person and lifetime totals by currency, excluding test money. */
    readonly history: Method<"orders.history">;
    /** Payments, their line allocations and the current balance or credit. */
    readonly funding: Method<"orders.funding">;
    /** Outstanding quantities, shipping addresses, stock picks and courier observations. */
    packing(input: { readonly id: string }): Promise<Calls["orders.get"]["output"]>;
    readonly slips: Method<"orders.slips">;
    /** Reuse `once` to retry an email. Without it, each direct request or handler run is a new send. */
    readonly correctTracking: Method<"orders.correct_tracking">;
    /** Undo a mistaken handover or pickup. */
    readonly stepBack: Method<"orders.step_back">;
    /** Confirm delivery of the reviewed sent parcels, including their cash. */
    readonly markDelivered: Method<"orders.mark_delivered">;
    /** Acknowledge a late delivery without changing the shipment or cash. */
    readonly arrivalSeen: Method<"orders.arrival_seen">;
    /** Any order. */
    get(which: { readonly id: string }): Promise<Order | null>;
    /** One page of the orders, at most `limit`, the newest first. Some may still wait for their money. */
    list<const O>(
      options: ListOptions<O, Paged<O> & WithStatus>,
    ): Promise<Page<Order, Flag<O, "total">>>;
    /** All of them: `await` it for a list of up to 1,000, or loop with `for await`. */
    all(options?: WithStatus): Everything<Order>;
    /**
     * Says that a parcel is on its way, as staff do in Studio. The buyer gets an email.
     * `items` is what is in it. Without it, everything goes that still has to be sent and is there.
     *
     * It is refused as "condition" if nothing is left to send, if `items` has more of a line than is still
     * to be sent, if nobody has paid the order or chosen to pay at the door, and if the buyer collects it, so that its `address` is
     * `null`. It is refused as "invalid" if the order has no such line.
     */
    send(which: { readonly id: string }, options?: SendOptions): Promise<void>;
    /**
     * Says what became of a parcel, such as from the webhook of a courier. A later report corrects the
     * one before. Reporting delivery records the cash the courier collected. Correcting that report
     * reverses the payment. Staff decide what happens to the items in a returned or lost parcel.
     *
     * If a parcel is delivered after staff have decided about it, Home tells them.
     *
     * It is refused as "condition" if the buyer collects the order, or gave back some of the parcel before
     * it is said to be back or lost. It is
     * refused as "invalid" if several parcels have left and `parcel` doesn't say which one it is.
     */
    report(which: { readonly id: string }, report: ParcelReport): Promise<void>;
    /** Tells the buyer they can come for the order. */
    ready(which: { readonly id: string }): Promise<void>;
    /** The buyer picked up the order. It need not have been marked ready. */
    collected(which: { readonly id: string }): Promise<void>;
    /** What the buyer paid for these pieces, after discounts. */
    priceOf(
      which: { readonly id: string },
      change: Pick<TakeBack, "from" | "things">,
    ): Promise<Money>;
    /** Takes back part of an order or leaves it out before shipment. */
    takeBack(which: { readonly id: string }, change: TakeBack): Promise<void>;
    /** Puts a lost or returned parcel back in the queue to send. */
    sendAgain(which: { readonly id: string }, options: { readonly parcel: number }): Promise<void>;
    /** Cancels a lost or returned parcel. Pass a refund to give money back too. */
    cancelParcel(which: { readonly id: string }, options: CancelParcel): Promise<void>;
    /**
     * Cancels a whole order and gives all of its money back. What wasn't sent can be bought again.
     * Your handlers hear "order.cancelled". A second time changes nothing.
     */
    cancel(which: { readonly id: string }): Promise<void>;
    readonly mine: Wrong<Say<"noCart">>;
  };
  readonly cart: Unavailable<Say<"noCart">>;
  readonly checkout: Unavailable<Say<"noCart">>;
}
export interface Shop<S extends SiteDefinition> extends Goods<S> {
  /** The visitor's cart. Every method returns the cart as it is now, in this language. */
  readonly cart: {
    /** Reprice this cart and the catalogue in the selected market. A switch clears the code. */
    selectMarket(market: string, options?: CartEdit<Language<S>>): Promise<Cart>;
    get(options?: InLanguage<Language<S>>): Promise<Cart>;
    /** Adds to what is there. A `note` is the buyer's wish for this line, such as the words on a cake. */
    add(
      variantId: string,
      quantity?: number,
      options?: InLanguage<Language<S>> & { note?: string },
    ): Promise<Cart>;
    /** Sets the number. 0 takes it out. */
    set(lineId: string, quantity: number, options?: CartEdit<Language<S>>): Promise<Cart>;
    /** An unknown code adds a message to `problems`. An empty text removes the code. */
    applyCode(code: string, options?: CartEdit<Language<S>>): Promise<Cart>;
  };
  readonly checkout: {
    /**
     * Holds the stock and leads to the page where the buyer gives an address, chooses delivery and pays:
     * Pakshi's own, or yours in `pages: { checkout: "/checkout" }`. It tells them about anything that sold
     * out or changed its price. Whoever has paid goes on to the page of their order. For an action, which
     * returns what this gives.
     */
    start(options?: CartEdit<Language<S>>): Promise<{ readonly url: string } & Go>;
    /**
     * What your own checkout page shows, for a query. The address of the page says which checkout it is.
     * Send the full address again when any part changes. Pass an empty string to clear a saved field.
     * On a stale quote, pass the submitted mark as `previousSeen` and show the new terms.
     * Returns `null` for an unknown checkout. Redirects to payment status while the bank confirms, then to the order.
     */
    open(chosen?: CheckoutChoice): Promise<OpenedCheckout | null>;
    /**
     * Places the order of your own checkout page, for an action. Return what it gives, and the buyer goes
     * to pay. What is wrong stands beside the inputs with the names of `CheckoutTyped`. If the total isn't
     * the one in `seen` any more, it is refused as "condition", and nothing is charged.
     */
    place(
      typed: CheckoutTyped & { readonly seen: string; readonly acceptedChanges?: boolean },
    ): Promise<{ readonly url: string } & Go>;
  };
  readonly orders: {
    /**
     * The order of the page in `pages: { order: "/order" }`, by the `order` in its address, also in
     * another browser than the one that bought. `null` if there is none. The address proves no payment:
     * the `status` is `"unpaid"` until the money is there.
     */
    get(which: { readonly link: string }): Promise<OpenedOrder | null>;
    /** Accept or decline the exact proposal shown on the private order page. */
    readonly respond: Method<"shop.orders.respond">;
    /** Send the buyer's choice and the shipping deduction they saw. Reuse once for retries. */
    readonly requestReturn: Method<"shop.orders.requestReturn">;
    /** The orders of the visitor's account, newest first. */
    mine(): Promise<readonly Order[]>;
  };
}

export interface ProductQuery extends Among {
  readonly language?: string;
}

const refundFor = (target: Calls["orders.review_refund"]["input"]["for"]) =>
  target.kind === "return" ? target : { ...target, amount: encodeMoney(target.amount) };

/** The Runtime sends each request in the state that the shop stored. */
function readReceipt({ returnRequests, ...order }: Receipt): OpenedOrder {
  if (!returnRequests) return order;
  const requests = returnRequests.requests.map((request) => ({
    ...request,
    ...toldOf(request, order.status === "cancelled"),
  }));
  return { ...order, returnRequests: { ...returnRequests, requests } };
}

/** The checkout that the address of the page names. */
const checkoutOf = ({ page }: Context) =>
  new URLSearchParams(page.split("?")[1]).get("checkout") ?? "";

export function shopClient(scope: Scope) {
  const { ask } = scope;
  const speaking = ({ language }: { readonly language?: string } = {}) => ({
    language: languageOf(scope, language),
  });
  const editing = ({ revision, ...options }: CartEdit<string> = {}) => ({
    ...speaking(options),
    ...(revision !== undefined && { revision }),
  });
  const readProducts = async (
    { category, search, tag, options, inStock, language }: ProductQuery,
    listing: ReturnType<typeof listingOf>,
  ) =>
    showPage<CallResult<"shop.products.list">["items"][number], boolean>(
      await ask("shop.products.list", {
        category: category ?? null,
        search: search ?? null,
        ...(tag !== undefined && { tag }),
        ...(options && { options }),
        ...(inStock && { inStock }),
        ...listing,
        language: languageOf(scope, language),
      }),
    );
  const readOrders = async ({ status }: WithStatus, listing: ReturnType<typeof listingOf>) =>
    showPage<CallResult<"orders.all">["items"][number], boolean>(
      await ask("orders.all", { status: status ?? null, ...listing }),
    );
  return {
    availability: ({ products }: { readonly products: readonly string[] }) =>
      ask("catalogue.availability", { products }),
    pricing: pricingClient(scope),
    delivery: deliveryClient(scope),
    taxes: taxClient(scope),
    markets: () => ask("pricing.markets", {}),
    stock: stockClient(scope),
    drafts: draftsClient(scope),
    sales: {
      summary: (input: Calls["shop.sales"]["input"]) => ask("shop.sales", input),
      overTime: (input: Calls["shop.sales_over_time"]["input"]) =>
        ask("shop.sales_over_time", input),
      exportOrders: (input: Calls["shop.export_orders"]["input"]) =>
        ask("shop.export_orders", input),
      exportSales: (input: Calls["shop.export_sales"]["input"]) => ask("shop.export_sales", input),
    },
    products: {
      get: async (
        which: { readonly slug: string } | { readonly id: string },
        options: { readonly language?: string } = {},
      ) => {
        const product = await ask("shop.products.get", {
          by: which,
          language: languageOf(scope, options.language),
        });
        noteHeadOf(product);
        return product;
      },
      list: async (options: ProductQuery & PageOptions = {}) =>
        readProducts(options, listingOf(options)),
      all: (options: ProductQuery = {}) =>
        everything("products", (listing) => readProducts(options, listing)),
    },
    categories: async (options?: { language?: string }) =>
      ask("shop.categories", speaking(options)),
    cart: {
      selectMarket: (market: string, options?: CartEdit<string>) =>
        ask("shop.cart.market", { market, ...editing(options) }),
      get: async (options?: { language?: string }) => ask("shop.cart.get", speaking(options)),
      add: async (
        variantId: string,
        quantity = 1,
        { note = null, ...options }: { note?: string | null; language?: string } = {},
      ) => ask("shop.cart.add", { ...speaking(options), variantId, quantity, note }),
      set: async (lineId: string, quantity: number, options?: CartEdit<string>) =>
        ask("shop.cart.set", { ...editing(options), lineId, quantity }),
      applyCode: async (code: string, options?: CartEdit<string>) =>
        ask("shop.cart.applyCode", { ...editing(options), code }),
    },
    checkout: {
      start: async (options?: CartEdit<string>) =>
        leadTo(
          await ask("shop.checkout", {
            ...editing(options),
            cameFrom: currentContext().page,
          }),
        ),
      open: async ({ previousSeen, billingCountry, billing, ...chosen }: CheckoutChoice = {}) => {
        const context = currentContext();
        context.hasPrivateLink = true;
        const opened = await ask("shop.open_checkout", {
          ...speaking(),
          checkout: checkoutOf(context),
          ...(previousSeen !== undefined && { previousSeen }),
          ...(billingCountry !== undefined && { billingCountry }),
          chosen: {
            ...Object.fromEntries(Object.entries(chosen).filter(([, value]) => value != null)),
            ...(billing !== undefined && { billing: billing && wireBilling(billing) }),
          },
          from: context.country,
        });
        if (!opened) return null;
        if ("ended" in opened) throw leadOn(context, opened.ended);
        const { typed } = opened;
        return {
          ...opened,
          typed: { ...typed, billing: typed.billing && readBilling(typed.billing) },
        };
      },
      place: async ({
        seen,
        acceptedChanges = false,
        billing,
        ...typed
      }: CheckoutTyped & { readonly seen: string; readonly acceptedChanges?: boolean }) =>
        leadTo(
          await ask("shop.place_order", {
            ...speaking(),
            checkout: checkoutOf(currentContext()),
            seen,
            acceptedChanges,
            typed: {
              ...Object.fromEntries(
                Object.entries(typed).map(([name, value]) => [name, value ?? ""]),
              ),
              ...(billing !== undefined && { billing: billing && wireBilling(billing) }),
            },
          }),
        ),
    },
    orders: {
      history: (input: Calls["orders.history"]["input"]) => ask("orders.history", input),
      queue: ({ where, ...input }: Calls["orders.list"]["input"]) =>
        ask("orders.list", { ...input, where: encodeFilter("orders", where ?? {}) }),
      funding: (input: Calls["orders.funding"]["input"]) => ask("orders.funding", input),
      packing: ({ id }: { readonly id: string }) => ask("orders.get", { order: id }),
      slips: (input: Calls["orders.slips"]["input"]) => ask("orders.slips", input),
      correctTracking: (input: Calls["orders.correct_tracking"]["input"]) =>
        ask("orders.correct_tracking", input),
      stepBack: (input: Calls["orders.step_back"]["input"]) => ask("orders.step_back", input),
      markDelivered: (input: Calls["orders.mark_delivered"]["input"]) =>
        ask("orders.mark_delivered", input),
      arrivalSeen: (input: Calls["orders.arrival_seen"]["input"]) =>
        ask("orders.arrival_seen", input),
      requestReturn: (
        input:
          | Calls["shop.orders.requestReturn"]["input"]
          | Calls["orders.request_return"]["input"],
      ) => {
        if ("id" in input) return ask("orders.request_return", input);
        currentContext().hasPrivateLink = true;
        return ask("shop.orders.requestReturn", input);
      },
      decideReturn: (input: Calls["orders.decide_return"]["input"]) =>
        ask("orders.decide_return", input),
      inspectReturn: (input: Calls["orders.inspect_return"]["input"]) =>
        ask("orders.inspect_return", input),
      reviewRefund: (input: Calls["orders.review_refund"]["input"]) =>
        ask("orders.review_refund", { ...input, for: refundFor(input.for) }),
      approveRefund: (input: Calls["orders.approve_refund"]["input"]) =>
        ask("orders.approve_refund", { ...input, for: refundFor(input.for) }),
      refunds: (input: Calls["orders.refunds"]["input"]) => ask("orders.refunds", input),
      checkRefund: (input: Calls["orders.check_refund"]["input"]) =>
        ask("orders.check_refund", input),
      retryRefund: (input: Calls["orders.retry_refund"]["input"]) =>
        ask("orders.retry_refund", input),
      depositRate: async () => (await ask("ways_to_pay.get", {})).depositRate,
      setDepositRate: (input: Calls["ways_to_pay.save_deposit"]["input"]) =>
        ask("ways_to_pay.save_deposit", input),
      claims: (input: Calls["orders.claims"]["input"]) => ask("orders.claims", input),
      replace: (input: Calls["orders.replace"]["input"]) => ask("orders.replace", input),
      exchangeChoices: (input: Calls["orders.exchange_choices"]["input"]) =>
        ask("orders.exchange_choices", input),
      reviewExchange: (input: Calls["orders.review_exchange"]["input"]) =>
        ask("orders.review_exchange", input),
      exchange: (input: Calls["orders.exchange"]["input"]) => ask("orders.exchange", input),
      respond: (input: Calls["shop.orders.respond"]["input"]) => {
        currentContext().hasPrivateLink = true;
        return ask("shop.orders.respond", input);
      },
      reviewEdit: (input: Calls["orders.review_edit"]["input"]) => ask("orders.review_edit", input),
      submitEdit: (input: Calls["orders.submit_edit"]["input"]) => ask("orders.submit_edit", input),
      decideEdit: (input: Calls["orders.decide_edit"]["input"]) => ask("orders.decide_edit", input),
      revisions: (input: Calls["orders.revisions"]["input"]) => ask("orders.revisions", input),
      reviewRevision: (input: Calls["orders.review_revision"]["input"]) =>
        ask("orders.review_revision", input),
      applyRevision: (input: Calls["orders.apply_revision"]["input"]) =>
        ask("orders.apply_revision", input),
      get: async (which: { readonly link: string } | { readonly id: string }) => {
        if ("id" in which) return ask("orders.one", { id: which.id });
        const { link } = which;
        currentContext().hasPrivateLink = true;
        const receipt = await ask("shop.orders.get", { link });
        return receipt && readReceipt(receipt);
      },
      mine: async () => ask("shop.orders.mine", {}),
      list: async (options: WithStatus & PageOptions = {}) =>
        readOrders(options, listingOf(options)),
      all: (options: WithStatus = {}) =>
        everything("orders", (listing) => readOrders(options, listing)),
      send: async (
        { id }: { readonly id: string },
        { items, once, tracking, revision, checkSlip }: SendOptions = {},
      ) => {
        await ask("orders.send", {
          id,
          ...(items && { items }),
          ...(checkSlip && { checkSlip }),
          ...(revision !== undefined && { revision }),
          ...(once !== undefined && { once }),
          tracking: tracking ?? null,
        });
      },
      report: async (
        { id }: { readonly id: string },
        { state, parcel, at, unfit, source }: ParcelReport,
      ) =>
        ask("orders.report", {
          id,
          parcel: parcel ?? null,
          state,
          ...(at && { at: at.getTime() }),
          ...(source && { source }),
          ...(unfit && { unfit }),
        }),
      ready: async ({ id }: { readonly id: string }) => {
        await ask("orders.ready", { id });
      },
      collected: ({ id }: { readonly id: string }) => ask("orders.collected", { id }),
      priceOf: (
        { id }: { readonly id: string },
        { from, things }: Pick<TakeBack, "from" | "things">,
      ) => ask("orders.price_of", { id, from, things }),
      takeBack: ({ id }: { readonly id: string }, { once, from, things, refund }: TakeBack) => {
        const taken = { id, once, from, things };
        return refund
          ? ask("orders.take_back_and_refund", { ...taken, amount: encodeMoney(refund) })
          : ask("orders.take_back", taken);
      },
      sendAgain: ({ id }: { readonly id: string }, { parcel }: { readonly parcel: number }) =>
        ask("orders.send_again", { id, parcel }),
      cancelParcel: ({ id }: { readonly id: string }, { once, parcel, refund }: CancelParcel) => {
        const taken = { id, once, parcel };
        return refund
          ? ask("orders.cancel_parcel_and_refund", { ...taken, amount: encodeMoney(refund) })
          : ask("orders.cancel_parcel", taken);
      },
      cancel: async ({ id }: { readonly id: string }) => ask("orders.cancel", { id }),
    },
  };
}
