import { AcceptedCart, type CartState } from "@pakshi/commerce-runtime";
import type { Attempt } from "@repo/checkout";
import { Effect, Option, Schema } from "effect";

import type { Checkout } from "./checkouts.js";
import type { CheckoutModules } from "./fulfilment.js";
import * as Recovery from "./recovery.js";

const Cart = Schema.Struct({
  ...AcceptedCart.fields,
  checkoutId: Schema.NonEmptyString,
  customerUserId: Schema.NullOr(Schema.NonEmptyString),
  recipientUserId: Schema.NullOr(Schema.NonEmptyString),
});
const encode = Schema.encodeSync(Schema.fromJsonString(Cart));
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Cart));
export type CartInspection = CartState | "evidence" | "customer" | "recipient";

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
  attempts,
}: Pick<CheckoutModules, "commerce" | "customers"> & { attempts: Recovery.Attempts }) {
  const capture = Effect.fnUntraced(function* (attempt: Attempt) {
    const {
      buyer,
      checkoutId,
      terms: { fulfilment },
    } = attempt;
    if (fulfilment.kind !== "order" || fulfilment.collection) return;
    const saved = yield* commerce.capture({ buyer, quoteId: fulfilment.reference });
    if (!saved || !matches(attempt, saved)) return null;
    if ((yield* commerce.reconcile({ ...saved, checkoutId }, "inspect")) !== "held") return null;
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

  const reconcile = Effect.fnUntraced(function* (
    attempt: Attempt | Checkout,
    mode: "inspect" | "restore",
  ): Effect.fn.Return<CartInspection> {
    const body = yield* Effect.orElseSucceed(
      Effect.tryPromise(() => Recovery.cartEvidence(attempts, attempt)),
      () => null,
    );
    const data = decode(body);
    if (Option.isNone(data)) return "evidence";
    const cart = data.value;
    if (cart.checkoutId !== attempt.checkoutId || !matches(attempt, cart)) return "evidence";
    const {
      customerId,
      quote: { recipientId },
    } = cart;
    if (customerId && (yield* customers.userId(customerId)) !== cart.customerUserId)
      return "customer";
    if (recipientId && (yield* customers.userId(recipientId)) !== cart.recipientUserId)
      return "recipient";
    return yield* commerce.reconcile(cart, mode);
  });

  const prepare = Effect.fnUntraced(function* (row: Checkout) {
    const item = row.terms.fulfilment;
    if (item.kind !== "order" || item.collection) return true;
    const state = yield* reconcile(row, "restore");
    return state === "held" || (state === "paid" && row.status === "paid");
  });

  const release = Effect.fnUntraced(function* (row: Checkout) {
    const item = row.terms.fulfilment;
    if (item.kind !== "order" || item.collection) return;
    if ((yield* reconcile(row, "restore")) === "held")
      yield* commerce.release({ buyer: row.buyer, quoteId: item.reference });
  });

  return { capture, reconcile, prepare, release };
}
