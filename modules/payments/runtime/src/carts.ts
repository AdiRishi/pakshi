import { AcceptedCart } from "@pakshi/commerce-runtime";
import type { Attempt } from "@repo/checkout";
import { Effect, Schema } from "effect";

import type { CheckoutModules } from "./fulfilment.js";

const Cart = Schema.Struct({
  ...AcceptedCart.fields,
  checkoutId: Schema.NonEmptyString,
  customerUserId: Schema.NullOr(Schema.NonEmptyString),
  recipientUserId: Schema.NullOr(Schema.NonEmptyString),
});
const encode = Schema.encodeSync(Schema.fromJsonString(Cart));

function matches({ buyer, idempotencyKey, terms }: Attempt, cart: AcceptedCart) {
  const { quote } = cart;
  const item = terms.fulfilment;
  return (
    buyer === cart.buyer &&
    idempotencyKey === "quote:" + quote.id &&
    terms.offer === "cart" &&
    terms.title === quote.lines[0].title &&
    terms.amount === quote.amount &&
    terms.currency === quote.currency &&
    item.kind === "order" &&
    !item.collection &&
    item.reference === quote.id &&
    item.customerId === cart.customerId &&
    item.recipientId === quote.recipientId
  );
}

export function cartRecovery({
  commerce,
  customers,
}: Pick<CheckoutModules, "commerce" | "customers">) {
  const capture = Effect.fnUntraced(function* (attempt: Attempt) {
    const {
      buyer,
      checkoutId,
      terms: { fulfilment },
    } = attempt;
    if (fulfilment.kind !== "order" || fulfilment.collection) return;
    const saved = yield* commerce.capture({ buyer, quoteId: fulfilment.reference });
    if (!saved || !matches(attempt, saved)) return null;
    const {
      customerId,
      quote: { cartId, revision, recipientId },
    } = saved;
    const customerUserId = customerId && (yield* customers.userId(customerId));
    const recipientUserId = recipientId && (yield* customers.userId(recipientId));
    if ((customerId && !customerUserId) || (recipientId && !recipientUserId)) return null;
    return {
      cartId,
      revision,
      body: encode({ ...saved, checkoutId, customerUserId, recipientUserId }),
    };
  });

  return { capture };
}
