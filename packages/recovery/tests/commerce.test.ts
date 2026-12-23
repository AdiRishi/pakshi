import assert from "node:assert/strict";
import { test } from "node:test";

import { Effect } from "effect";

import { basket, buyer, cart, page, rehearsal } from "./checkout.ts";

const run = Effect.runPromise;

await test("a buyer opens a payment page after backup and pays on that page after restore", async (context) => {
  const { checkout, recipientId, backup, restore, pay, delivered } = await rehearsal(context);
  const report = await backup();
  assert.equal(report.counts.payments_checkouts, 0);
  const key = { buyer, idempotencyKey: "recording-1" };
  const original = page(await run(checkout.start({ ...key, offer: "recording", recipientId })));
  const restored = await restore();
  const { checkoutId, url } = original;
  assert.ok((await run(restored.status({ buyer: "guest:other", checkoutId }))) === null);
  const resumed = page(await run(restored.recover(key)));
  assert.equal(resumed.checkoutId, checkoutId);
  assert.ok(resumed.url === url);
  await pay(restored, url);
  await run(restored.drain());
  const paid = await run(restored.recover(key));
  assert.equal(paid?.status, "paid");
  assert.partialDeepStrictEqual(paid, {
    checkoutId,
    fulfilment: "fulfilled",
    refunded: 0,
  });
  assert.equal(await run(restored.access.read.has("kim", "harbour")), true);
  assert.deepEqual(
    delivered.map((event) => event.checkoutId),
    [checkoutId],
  );
});

await test("the held cart settles its saved stock and gift credit once after restore", async (context) => {
  const { checkout, recipientId, backup, restore, pay, delivered } = await rehearsal(context);
  const { key, confirmation, giftCardCode } = await basket(checkout, recipientId);
  const { checkoutId, url } = page(confirmation);
  const report = await backup(url, giftCardCode);
  assert.equal(report.counts.evidence_payments_paid_events, 0);
  assert.equal(report.counts.test_payment_sessions, undefined);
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
  await pay(restored, url);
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
  assert.equal(await run(restored.access.read.has("kim", "harbour")), true);
  assert.deepEqual(
    delivered.map((event) => event.checkoutId),
    [checkoutId],
  );
});

await test("a later refund reverses the saved sale without reviving order links or replaying deliveries", async (context) => {
  const { checkout, recipientId, backup, restore, pay, delivered } = await rehearsal(context);
  const pass = page(
    await run(
      checkout.start({
        buyer,
        idempotencyKey: "library",
        offer: "pass",
        subscriberId: recipientId,
      }),
    ),
  );
  await pay(checkout, pass.url);
  const { key, confirmation, giftCardCode } = await basket(checkout, recipientId);
  const { checkoutId, url } = page(confirmation);
  await pay(checkout, url);
  await run(checkout.refund({ checkoutId, idempotencyKey: "partial", amount: 100 }));
  await run(checkout.drain());
  const order = await run(checkout.orders.site.byCheckout({ checkoutId }, buyer));
  assert.ok(order);
  const { orderId } = order;
  const staff = await run(checkout.orders.staff.get({ orderId }));
  assert.ok(staff);
  const pack = { orderId, revision: staff.revision, action: "pack" } as const;
  assert.equal((await run(checkout.orders.staff.update(pack))).status, "updated");
  const link = await run(checkout.orders.staff.issueLink({ orderId }));
  assert.ok(link);
  const report = await backup(url, pass.url, giftCardCode, link.token);
  assert.partialDeepStrictEqual(report.counts, {
    payments_checkouts: 2,
    payments_refunds: 1,
    evidence_payments_paid_events: 2,
    orders: 1,
    orders_actions: 1,
    orders_refunds: 1,
    access_purchases: 1,
    access_memberships: 1,
    subscription_periods: 1,
    commerce_purchases: 1,
    commerce_stock_changes: 3,
    commerce_gift_changes: 3,
  });
  for (const name of [
    "orders_links",
    "test_payment_sessions",
    "test_payment_refunds",
    "payments_paid_events",
    "site_session",
    "site_account",
    "test_auth_messages",
    "payments_credentials",
  ]) {
    assert.equal(report.counts[name], undefined);
  }
  const final = { checkoutId, idempotencyKey: "remaining", amount: 900 };
  assert.deepEqual(await run(checkout.refund(final)), { status: "succeeded", refunded: 1000 });

  const restored = await restore();
  assert.equal(await run(restored.customers.lookup("kim")), recipientId);
  assert.partialDeepStrictEqual(await run(restored.subscriptions.list("kim")), [
    { agreementId: pass.checkoutId, status: "active" },
  ]);
  assert.deepEqual(
    await run(restored.access.read.resources("kim")),
    new Set(["harbour", "island"]),
  );
  assert.equal(await run(restored.orders.site.get({ orderId, token: link.token }, null)), null);
  assert.partialDeepStrictEqual(await run(restored.orders.staff.get({ orderId })), {
    status: "packed",
    refunded: 100,
    refunds: [{ refunded: 100 }],
  });
  assert.equal((await run(restored.orders.staff.update(pack))).status, "updated");
  const recovered = await run(restored.recover(key));
  assert.equal(recovered?.status, "paid");
  assert.partialDeepStrictEqual(recovered, {
    checkoutId,
    refunded: 1000,
  });
  await run(restored.drain());
  assert.deepEqual(await run(restored.refund(final)), { status: "succeeded", refunded: 1000 });
  await run(restored.drain());
  assert.partialDeepStrictEqual(await run(restored.orders.staff.get({ orderId })), {
    status: "cancelled",
    refunded: 1000,
    stockPending: false,
  });
  assert.deepEqual(await run(restored.access.read.resources("kim")), new Set(["island"]));
  assert.partialDeepStrictEqual(await run(restored.commerce.staff.overview()), {
    stock: [{ onHand: 5, held: 0 }],
    giftCards: [{ balance: 300, held: 0 }],
  });
  assert.deepEqual(delivered, []);
});

await test("a gift-only sale and its reversal survive without a payment session", async (context) => {
  const { checkout, recipientId, backup, restore } = await rehearsal(context);
  const { confirmation, giftCardCode } = await basket(checkout, recipientId, 2000);
  assert.equal(confirmation.status, "paid");
  const { checkoutId } = confirmation;
  await run(checkout.drain());
  const reversal = { checkoutId, amount: 0, idempotencyKey: "reverse" };
  await run(checkout.refund(reversal));
  await run(checkout.drain());
  await backup(giftCardCode);
  const restored = await restore();
  assert.deepEqual(await run(restored.refund(reversal)), { status: "succeeded", refunded: 0 });
  await run(restored.drain());
  assert.partialDeepStrictEqual(await run(restored.orders.site.byCheckout({ checkoutId }, buyer)), {
    status: "cancelled",
    amount: 0,
    terms: { giftCard: 1300 },
  });
  assert.equal(await run(restored.access.read.has("kim", "harbour")), false);
  const changes = await run(restored.commerce.staff.giftChanges({ giftCardId: "card" }));
  assert.deepEqual(
    changes.map(({ kind, delta }) => [kind, delta]),
    [
      ["refund", 1300],
      ["sale", -1300],
      ["hold", 0],
      ["issue", 2000],
    ],
  );
  assert.partialDeepStrictEqual(await run(restored.commerce.staff.overview()), {
    giftCards: [{ balance: 2000, held: 0 }],
  });
});

await test("a paid cart missing its accepted quote stays pending for reconciliation", async (context) => {
  const { checkout, recipientId, backup, restore, pay, delivered } = await rehearsal(context);
  await backup();
  const { key, confirmation } = await basket(checkout, recipientId);
  const { checkoutId, url } = page(confirmation);
  const restored = await restore();
  await pay(restored, url);
  const recovered = await run(restored.recover(key));
  assert.equal(recovered?.status, "paid");
  assert.partialDeepStrictEqual(recovered, {
    checkoutId,
    fulfilment: "pending",
    refunded: 0,
  });
  assert.equal(await run(restored.orders.site.byCheckout({ checkoutId }, buyer)), null);
  assert.equal(await run(restored.access.read.has("kim", "harbour")), false);
  assert.deepEqual(delivered, []);
});
