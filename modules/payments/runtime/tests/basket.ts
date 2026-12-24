import { makeCommerce, type CommerceOptions, type SaveResult } from "@pakshi/commerce-runtime";
import { makeOrders } from "@pakshi/orders-runtime";
import { env } from "cloudflare:workers";
import { Effect } from "effect";

import { buyer, storefront, type Storefront } from "./storefront.ts";

type Commerce = ReturnType<typeof makeCommerce>;
type Orders = ReturnType<typeof makeOrders>;

const create = (idempotencyKey: string) => ({ idempotencyKey, revision: null });
const market = { market: "uk", currency: "GBP" };
const active = true;
const variants = [
  { id: "map", title: "Printed map", amount: 500, fulfilment: { kind: "physical" } },
  {
    id: "audio",
    title: "Harbour Loop",
    amount: 800,
    fulfilment: { kind: "access", resource: "harbour-loop" },
  },
  {
    id: "beach",
    title: "Beach walk",
    amount: 400,
    fulfilment: { kind: "access", resource: "beach" },
  },
] as const;

const saved = Effect.fnUntraced(function* (effect: Effect.Effect<SaveResult>) {
  const { status } = yield* effect;
  if (status !== "saved") throw new Error(status);
});

interface Shop extends Storefront {
  readonly commerce: Commerce;
}

/** The same site with Commerce, five maps in stock, 10% added tax and £1 postage. */
export const shop = Effect.fnUntraced(function* (
  discounts: CommerceOptions["discounts"] = {},
): Effect.fn.Return<Shop> {
  const { DB: db } = env;
  const commerce = makeCommerce({ db, discounts });
  const orders = makeOrders({
    db,
    restoreStock: Effect.fnUntraced(function* ({ reference, idempotencyKey, lines, reason }) {
      const { status } = yield* commerce.restock({
        quoteId: reference,
        idempotencyKey,
        lines,
        reason,
      });
      if (status !== "saved") return yield* Effect.fail(status);
    }),
  });
  yield* commerce.initialize();
  const { staff } = commerce;
  for (const { id, title, amount, fulfilment } of variants) {
    const item = { ...create(id), id, title, active };
    yield* saved(staff.saveProduct({ ...item, description: title }));
    yield* saved(staff.saveVariant({ ...item, productId: id, fulfilment, taxClass: "standard" }));
    yield* saved(staff.savePrice({ ...create(id), ...market, variantId: id, amount, active }));
  }
  const stock = { variantId: "map", delta: 5, reason: "Stock delivery" };
  yield* saved(staff.adjustStock({ ...create("inventory"), ...stock }));
  yield* saved(
    staff.saveTax({
      ...create("tax"),
      ...market,
      country: "GB",
      mode: "exclusive",
      rates: { standard: 1000 },
      taxShipping: false,
    }),
  );
  yield* saved(
    staff.saveShipping({
      ...create("postage"),
      ...market,
      id: "post",
      label: "First class",
      kind: "shipping",
      active,
      amount: 100,
    }),
  );
  return { ...(yield* storefront({ orders, sources: { commerce } })), commerce, orders };
});

const address = {
  name: "Alex Walker",
  line1: "4 River St",
  city: "London",
  postalCode: "E1 2AB",
  country: "GB",
};
const giftCardCode = "d390f5439984400fa2c5b63df7e67109";

/** Two maps and two recordings for Kim, bought by Alex, with some gift credit. */
export const basket = Effect.fnUntraced(function* ({ commerce, customers }: Shop, credit = 300) {
  const { site, staff } = commerce;
  yield* saved(
    staff.issueGiftCard({
      id: "card",
      idempotencyKey: "gift",
      code: giftCardCode,
      amount: credit,
      currency: "GBP",
    }),
  );
  const cart = { buyer, cartId: "walks" };
  yield* saved(
    site.saveCart({
      ...market,
      ...cart,
      idempotencyKey: "basket",
      revision: null,
      giftCardCode,
      lines: [
        { variantId: "map", quantity: 2 },
        { variantId: "audio", quantity: 1 },
        { variantId: "beach", quantity: 1 },
      ],
      delivery: { methodId: "post", address },
    }),
  );
  const recipientId = yield* customers.resolve("kim");
  const customerId = yield* customers.resolve("alex");
  const result = yield* site.prepare({ ...cart, recipientId, customerId });
  if (result.status !== "ready") throw new Error(JSON.stringify(result));
  return { source: "commerce", buyer, quoteId: result.quote.id, recipientId, customerId };
});

export const orderFor = Effect.fnUntraced(function* ({ site, staff }: Orders, checkoutId: string) {
  const order = yield* site.byCheckout({ checkoutId }, buyer);
  const found = order && (yield* staff.get({ orderId: order.orderId }));
  if (!found) throw new Error("Missing order");
  return found;
});
