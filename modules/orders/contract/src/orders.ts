import { Delivery, RefundBalance, RefundHistory } from "@repo/payments-contract";
import { Contact } from "@repo/quotes";
import * as Schema from "effect/Schema";

const identifier = Schema.NonEmptyString.check(Schema.isTrimmed());
export const OrdersOptions = Schema.Struct({
  /** The site's order page, which opens private links. */
  path: Schema.String.check(Schema.isPattern(/^\/(?!\/)[^\\#?\s]*$/u), Schema.isMaxLength(1024)),
});
export type OrdersOptions = typeof OrdersOptions.Type;

const name = identifier.check(Schema.isMaxLength(256));
const positive = Schema.Int.check(Schema.isGreaterThan(0));
const uuid = Schema.String.check(Schema.isUUID(4));
const orderId = Schema.String.check(Schema.isPattern(/^ord_[a-f0-9]{32}$/u));
const payment = {
  checkoutId: identifier,
  amount: Schema.Natural,
  currency: Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u)),
};

const method = { label: name, methodId: Schema.optionalKey(name) };
export const OrderDelivery = Schema.Union([
  Schema.Struct({ ...method, kind: Schema.Literal("collection") }),
  Schema.Struct({
    ...method,
    kind: Schema.Literal("shipping"),
    address: Schema.Struct({
      name,
      line1: name,
      line2: Schema.optionalKey(name),
      city: name,
      region: Schema.optionalKey(name),
      postalCode: name,
      country: Schema.String.check(Schema.isPattern(/^[A-Z]{2}$/u)),
    }),
  }),
]);
export type OrderDelivery = typeof OrderDelivery.Type;

export const OrderQuantity = Schema.Struct({ variantId: name, quantity: positive });
export type OrderQuantity = typeof OrderQuantity.Type;
export const OrderLine = Schema.Struct({
  ...OrderQuantity.fields,
  kind: Schema.Literals(["physical", "access"]),
  title: name,
  productId: Schema.optionalKey(name),
  variantTitle: Schema.optionalKey(name),
  /** The shop's own code for what was sold, as it was at the sale. */
  sku: Schema.optionalKey(name),
  unitPrice: positive,
  /** The normal price, if a price list made this one lower, and the name of that list. */
  reduced: Schema.optionalKey(Schema.Struct({ from: positive, label: name })),
  discount: Schema.Natural,
  discountLabel: Schema.NullOr(name),
  /** This line's share of the promotion code. */
  promotion: Schema.Natural,
  rateBps: Schema.Natural,
  /** Part of `total`, whether the price included it or checkout added it. */
  tax: Schema.Natural,
  /** What the buyer paid for the line, after discounts and with tax. */
  total: Schema.Natural,
});
export type OrderLine = typeof OrderLine.Type;

export const OrderTerms = Schema.Struct({
  reference: identifier,
  lines: Schema.Array(OrderLine).check(Schema.isNonEmpty(), Schema.isMaxLength(100)),
  delivery: OrderDelivery,
  subtotal: Schema.Natural,
  discount: Schema.Natural,
  shipping: Schema.Natural,
  shippingTax: Schema.Natural,
  /** The tax on every line and on the delivery fee. */
  tax: Schema.Natural,
  taxMode: Schema.Literals(["inclusive", "exclusive"]),
  giftCard: Schema.Natural,
  /** The module that takes returned goods back into stock. Null when nobody counts them. */
  stockedBy: Schema.NullOr(name),
});
export type OrderTerms = typeof OrderTerms.Type;

export const OrderContact = Contact;
export type OrderContact = typeof OrderContact.Type;

export const OrderLookup = Schema.Struct({ orderId });
export type OrderLookup = typeof OrderLookup.Type;
export const OrderQuery = Schema.Struct({ orderId, token: Schema.optionalKey(uuid) });
export type OrderQuery = typeof OrderQuery.Type;
export const OrderByCheckout = Schema.Struct({ checkoutId: payment.checkoutId });
export type OrderByCheckout = typeof OrderByCheckout.Type;
export const OrderLink = Schema.Struct({
  orderId,
  url: Schema.String,
  expiresAt: Schema.Natural,
});
export type OrderLink = typeof OrderLink.Type;

export const OrderStatus = Schema.Literals([
  "placed",
  "packed",
  "dispatched",
  "delivered",
  "collected",
  "cancelled",
  "partiallyReturned",
  "returned",
]);
export type OrderStatus = typeof OrderStatus.Type;

const summary = {
  orderId,
  /** Counts up from 1 on each site, without gaps. Use it on an invoice. */
  number: positive,
  /** Whoever the shop writes to about this order. */
  contact: OrderContact,
  checkoutId: payment.checkoutId,
  createdAt: Schema.Natural,
  status: OrderStatus,
  amount: payment.amount,
  currency: payment.currency,
  refunded: Schema.Natural,
};
export const Order = Schema.Struct({
  ...summary,
  terms: OrderTerms,
  tracking: Schema.NullOr(name),
  returned: Schema.Array(OrderQuantity),
});
export type Order = typeof Order.Type;

/**
 * Goods on their way back to stock. They wait while the module that counts them is switched off.
 * A failed return waits for staff to try again. Null once nothing is left to do.
 */
export const StockReturn = Schema.NullOr(Schema.Literals(["pending", "failed"]));
export type StockReturn = typeof StockReturn.Type;

export const StaffOrder = Schema.Struct({
  ...Order.fields,
  buyer: identifier,
  paymentId: identifier,
  /** Send this back with a change, so nobody changes an order that they have not seen. */
  revision: uuid,
  stockReturn: StockReturn,
  /** What the buyer paid for the goods that came back, with tax and without postage. */
  returnedValue: Schema.Natural,
  linkAvailable: Schema.Boolean,
  /** Gift credit that went back to the card, in minor units. */
  giftReturned: Schema.Natural,
  /** Null if Payments does not know the checkout. */
  balance: Schema.NullOr(RefundHistory),
  /** Whether the buyer has what they paid for. Staff can try a failed delivery again. */
  delivery: Schema.NullOr(Delivery),
  /** The modules that deliver this sale. It waits while one of them is switched off. */
  needs: Schema.Array(Schema.String),
});
export type StaffOrder = typeof StaffOrder.Type;

const page = {
  /** The `nextCursor` of the page before. */
  cursor: Schema.optionalKey(orderId),
  /** Up to 100. The default is 25. */
  limit: Schema.optionalKey(positive.check(Schema.isLessThanOrEqualTo(100))),
};
/** What a buyer can ask about their own orders. */
export const OwnOrders = Schema.Struct(page);
export type OwnOrders = typeof OwnOrders.Type;
export const OwnOrderPage = Schema.Struct({
  items: Schema.Array(Order),
  nextCursor: Schema.NullOr(orderId),
});
export type OwnOrderPage = typeof OwnOrderPage.Type;

export const OrderList = Schema.Struct({
  q: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
  status: Schema.optionalKey(OrderStatus),
  ...page,
});
export type OrderList = typeof OrderList.Type;
export const OrderPage = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      ...summary,
      title: name,
      /** How many other lines the order has. */
      others: Schema.Natural,
      giftCard: OrderTerms.fields.giftCard,
      delivery: Schema.Literals(["collection", "shipping"]),
      stockReturn: StockReturn,
      balance: Schema.NullOr(RefundBalance),
    }),
  ),
  nextCursor: Schema.NullOr(orderId),
});
export type OrderPage = typeof OrderPage.Type;

/** What happened to an order. `refunded` means that the buyer has more of their money back. */
export const OrderEvent = Schema.Literals([
  "packed",
  "dispatched",
  "tracked",
  "delivered",
  "collected",
  "cancelled",
  "returned",
  "refunded",
]);
export type OrderEvent = typeof OrderEvent.Type;

const edit = { orderId, revision: uuid };
const quantities = Schema.Array(OrderQuantity).check(Schema.isNonEmpty(), Schema.isMaxLength(100));
export const OrderChange = Schema.Union([
  Schema.Struct({ ...edit, action: Schema.Literals(["pack", "deliver", "collect", "cancel"]) }),
  Schema.Struct({
    ...edit,
    action: Schema.Literal("dispatch"),
    tracking: Schema.optionalKey(name),
  }),
  Schema.Struct({ ...edit, action: Schema.Literal("track"), tracking: name }),
  Schema.Struct({ ...edit, action: Schema.Literal("return"), lines: quantities }),
]);
export type OrderChange = typeof OrderChange.Type;
export const OrderUpdate = Schema.Union([
  Schema.Struct({ status: Schema.Literal("updated"), order: StaffOrder }),
  Schema.Struct({ status: Schema.Literals(["invalid", "missing", "conflict"]) }),
]);
export type OrderUpdate = typeof OrderUpdate.Type;
