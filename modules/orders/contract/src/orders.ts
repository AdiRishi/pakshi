import { Schema } from "effect";

const identifier = Schema.NonEmptyString.check(Schema.isTrimmed());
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
  unitPrice: positive,
  discount: Schema.optionalKey(Schema.Natural),
  discountLabel: Schema.optionalKey(Schema.NullOr(name)),
});
export type OrderLine = typeof OrderLine.Type;

export const OrderTerms = Schema.Struct({
  reference: identifier,
  lines: Schema.Array(OrderLine).check(Schema.isNonEmpty(), Schema.isMaxLength(100)),
  delivery: OrderDelivery,
  subtotal: Schema.Natural,
  discount: Schema.Natural,
  shipping: Schema.Natural,
  tax: Schema.Natural,
  taxMode: Schema.Literals(["inclusive", "exclusive"]),
  giftCard: Schema.Natural,
});
export type OrderTerms = typeof OrderTerms.Type;

export const OrderLookup = Schema.Struct({ orderId });
export type OrderLookup = typeof OrderLookup.Type;
export const OrderQuery = Schema.Struct({ orderId, token: Schema.optionalKey(uuid) });
export type OrderQuery = typeof OrderQuery.Type;
export const OrderByCheckout = Schema.Struct({ checkoutId: payment.checkoutId });
export type OrderByCheckout = typeof OrderByCheckout.Type;
export const OrderLink = Schema.Struct({ orderId, token: uuid, expiresAt: Schema.Natural });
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

export const RefundEvidence = Schema.Struct({ refundId: identifier, refunded: Schema.Natural });
export type RefundEvidence = typeof RefundEvidence.Type;

export const StaffOrder = Schema.Struct({
  ...Order.fields,
  buyer: identifier,
  paymentId: identifier,
  revision: uuid,
  refunds: Schema.Array(RefundEvidence),
  stockPending: Schema.Boolean,
});
export type StaffOrder = typeof StaffOrder.Type;

export const OrderList = Schema.Struct({
  q: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
  status: Schema.optionalKey(OrderStatus),
  cursor: Schema.optionalKey(orderId),
  limit: Schema.optionalKey(positive.check(Schema.isLessThanOrEqualTo(100))),
});
export type OrderList = typeof OrderList.Type;
export const OrderPage = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      ...summary,
      title: name,
      giftCard: OrderTerms.fields.giftCard,
      delivery: Schema.Literals(["collection", "shipping"]),
      stockPending: Schema.Boolean,
    }),
  ),
  nextCursor: Schema.NullOr(orderId),
});
export type OrderPage = typeof OrderPage.Type;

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
