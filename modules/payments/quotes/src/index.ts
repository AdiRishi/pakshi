import { Schema } from "effect";

export * from "./price.ts";

const name = Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(256));
const positive = Schema.Int.check(Schema.isGreaterThan(0));
export const currency = Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u));
export const country = Schema.String.check(Schema.isPattern(/^[A-Z]{2}$/u));

/** Lowercase, so a rate and the items that need it can't differ by capitals. */
export const taxClass = name.check(Schema.isLowercased());
export const TaxMode = Schema.Literals(["inclusive", "exclusive"]);
export const rateBps = Schema.Natural.check(Schema.isLessThanOrEqualTo(10_000));
/** The rate in basis points for each tax class. */
export const TaxRates = Schema.Record(taxClass, rateBps);

export const Address = Schema.Struct({
  name,
  line1: name,
  line2: Schema.optionalKey(name),
  city: name,
  region: Schema.optionalKey(name),
  postalCode: name,
  country,
});

const Delivery = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("collection"),
    label: name,
    methodId: Schema.optionalKey(name),
  }),
  Schema.Struct({
    kind: Schema.Literal("shipping"),
    label: name,
    methodId: Schema.optionalKey(name),
    address: Address,
  }),
]);

const Fulfilment = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("physical") }),
  Schema.Struct({ kind: Schema.Literal("access"), resource: name }),
  /** The prepaid period is fixed when the buyer asks for the quote. */
  Schema.Struct({
    kind: Schema.Literal("pass"),
    plan: name,
    resources: Schema.NonEmptyArray(name),
    /** Absent for a new pass, whose agreement takes the checkout's ID. */
    agreementId: Schema.optionalKey(name),
    startsAt: Schema.Natural,
    endsAt: Schema.Natural,
  }),
]);

export const QuoteLine = Schema.Struct({
  /** Names the line within its quote. An offer uses its own key. */
  variantId: name,
  quantity: positive,
  title: name,
  productId: Schema.optionalKey(name),
  variantTitle: Schema.optionalKey(name),
  fulfilment: Fulfilment,
  taxClass,
  rateBps,
  unitPrice: positive,
  discount: Schema.Natural,
  discountLabel: Schema.NullOr(name),
  /** This line's share of the promotion code. */
  promotion: Schema.Natural,
  /** Part of `total`, whether the price included it or checkout added it. */
  tax: Schema.Natural,
  /** What the buyer pays for the line, after discounts and with tax. */
  total: Schema.Natural,
});
export type QuoteLine = typeof QuoteLine.Type;

/** What Payments needs to know about a sale, whoever priced it. */
export const Quote = Schema.Struct({
  id: name,
  currency,
  /** The customer who receives access. */
  recipientId: Schema.NullOr(name),
  lines: Schema.NonEmptyArray(QuoteLine),
  delivery: Schema.NullOr(Delivery),
  taxMode: TaxMode,
  subtotal: Schema.Natural,
  discount: Schema.Natural,
  shipping: Schema.Natural,
  shippingTax: Schema.Natural,
  /** The tax on every line and on the delivery fee. */
  tax: Schema.Natural,
  giftCard: Schema.Natural,
  amount: Schema.Natural,
});
export type Quote = typeof Quote.Type;
