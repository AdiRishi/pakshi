import assert from "node:assert/strict";
import { test } from "node:test";

import { Effect } from "effect";

import { basket, buyer, cart, page, rehearsal } from "./checkout.ts";

const run = Effect.runPromise;

await test("the held cart settles its saved stock and gift credit once after restore", async (context) => {
  const { checkout, backup, restore, pay, delivered } = await rehearsal(context);
  const { key, confirmation, giftCardCode } = await basket(checkout);
  const { checkoutId, url } = page(confirmation);
  await backup(url, giftCardCode);
  const restored = await restore();
  assert.partialDeepStrictEqual(await run(restored.commerce.site.cart(cart)), {
    acceptedQuoteId: key.quoteId,
    hasGiftCard: true,
    discountCode: "club",
  });
  assert.partialDeepStrictEqual(await run(restored.commerce.staff.overview()), {
    stock: [{ onHand: 5, held: 1, available: 4 }],
    giftCards: [{ balance: 300, held: 300, available: 0 }],
  });
  assert.ok(page(await run(restored.recover(key))).url === url);
  await pay(restored, checkoutId);
  await run(restored.drain());
  assert.partialDeepStrictEqual(await run(restored.orders.site.byCheckout({ checkoutId }, buyer)), {
    amount: 1000,
    status: "placed",
    terms: { reference: key.quoteId, subtotal: 1400, discount: 100, giftCard: 300 },
  });
  assert.partialDeepStrictEqual(await run(restored.commerce.staff.overview()), {
    stock: [{ onHand: 4, held: 0 }],
    giftCards: [{ balance: 0, held: 0 }],
  });
  assert.equal(await run(restored.access.has("kim", "harbour")), true);
  assert.equal(delivered.length, 1);
  assert.partialDeepStrictEqual(delivered, [{ payload: { checkout: { id: checkoutId } } }]);
});
