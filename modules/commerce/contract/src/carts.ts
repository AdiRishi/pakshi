import * as Quotes from "@repo/quotes";
import { Address, Contact } from "@repo/quotes";
import { Schema } from "effect";

import { Fulfilment } from "./catalogue.ts";
import { code, edit, market, name, positive, revision } from "./common.ts";

export { Address, Contact };
export type Address = typeof Address.Type;
export const CartLine = Schema.Struct({ variantId: name, quantity: positive });
export type CartLine = typeof CartLine.Type;
const lines = Schema.Array(CartLine).check(Schema.isMaxLength(100));
export const CartQuery = Schema.Struct({ cartId: name });
export type CartQuery = typeof CartQuery.Type;
export const ClaimCart = Schema.Struct({ ...CartQuery.fields, revision });
export type ClaimCart = typeof ClaimCart.Type;
const cart = { cartId: name, ...market, lines };
export const Cart = Schema.Struct({
  ...cart,
  delivery: Schema.optionalKey(
    Schema.Struct({ methodId: name, address: Schema.optionalKey(Address) }),
  ),
  contact: Schema.optionalKey(Contact),
  discountCode: Schema.optionalKey(name),
  revision,
  hasGiftCard: Schema.Boolean,
  acceptedQuoteId: Schema.NullOr(name),
});
export type Cart = typeof Cart.Type;
export const SaveCart = Schema.Struct({
  ...cart,
  delivery: Schema.optional(Schema.Struct({ methodId: name, address: Schema.optional(Address) })),
  /** Without it, the account of a signed-in visitor supplies the details. */
  contact: Schema.optional(Contact),
  discountCode: Schema.optional(name),
  ...edit,
  giftCardCode: Schema.optional(Schema.NullOr(code)),
});
export type SaveCart = typeof SaveCart.Type;

export const Prepare = Schema.Struct({ cartId: name, idempotencyKey: Schema.optionalKey(name) });
export type Prepare = typeof Prepare.Type;

const method = { methodId: name, label: name, revision };
export const Delivery = Schema.Union([
  Schema.Struct({ ...method, kind: Schema.Literal("collection") }),
  Schema.Struct({ ...method, kind: Schema.Literal("shipping"), address: Address }),
]);
export type Delivery = typeof Delivery.Type;

export const QuoteLine = Schema.Struct({
  ...Quotes.QuoteLine.fields,
  productId: name,
  variantRevision: revision,
  variantTitle: name,
  fulfilment: Fulfilment,
});
export type QuoteLine = typeof QuoteLine.Type;
export const Quote = Schema.Struct({
  ...Quotes.Quote.fields,
  cartId: name,
  revision,
  market: name,
  lines: Schema.NonEmptyArray(QuoteLine),
  delivery: Schema.NullOr(Delivery),
  taxRevision: revision,
  promotion: Schema.NullOr(Schema.Struct({ code: name, label: name, amount: Schema.Natural })),
  expiresAt: Schema.Natural,
});
export type Quote = typeof Quote.Type;

export const Requirement = Schema.Literals(["recipient", "contact", "delivery", "address"]);
export type Requirement = typeof Requirement.Type;
export const PrepareResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("incomplete"),
    requirements: Schema.NonEmptyArray(Requirement),
  }),
  Schema.Struct({
    status: Schema.Literal("blocked"),
    reason: Schema.Literals([
      "invalid",
      "missing",
      "empty",
      "changed",
      "unavailable",
      "stock",
      "quantity",
      "discount",
      "hook",
      "tax",
      "delivery",
      "giftCard",
      "amount",
    ]),
  }),
  Schema.Struct({ status: Schema.Literal("ready"), quote: Quote }),
]);
export type PrepareResult = typeof PrepareResult.Type;
/** The visitor has neither an account nor a guest credential. */
export const Forbidden = Schema.Struct({ status: Schema.Literal("forbidden") });
export type Forbidden = typeof Forbidden.Type;
