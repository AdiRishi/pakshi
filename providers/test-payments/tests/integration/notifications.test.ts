import {
  makePayments,
  type CheckoutInput,
  type PaidCheckout,
  type PaymentWebhook,
  type RefundedCheckout,
} from "@pakshi/payments-runtime";
import { env } from "cloudflare:workers";
import { Effect } from "effect";
import { expect, it } from "vitest";

import { makeTestPayments } from "../../src/index.ts";
import { audio, config, confirm, setup } from "../fixture.ts";

const order = {
  buyer: "guest:casey",
  idempotencyKey: "map-purchase",
  offer: "printed-map",
  title: "Printed map",
  amount: 1250,
  currency: "GBP",
  presentation: "hosted",
  returnUrl: "https://walks.example/orders",
  fulfilment: { kind: "order", reference: "cart-9" },
} satisfies CheckoutInput;

async function shop(test: ReturnType<typeof makeTestPayments>) {
  const orders: PaidCheckout[] = [];
  const options = {
    db: env.DB,
    attempts: env.ATTEMPTS,
    provider: test.provider,
    fulfil: (paid: PaidCheckout) =>
      Effect.sync(() => {
        orders.push(paid);
      }),
    onRefund: () => Effect.void,
  };
  const payments = makePayments(options);
  await Effect.runPromise(payments.initialize());
  const notify = (event: PaymentWebhook) => Effect.runPromise(payments.webhook(event));
  return { payments, options, notify, orders };
}

it("settles through the verified webhook before the buyer returns and fulfils one order across retries", async () => {
  const test = await setup();
  const { payments, options, orders, notify } = await shop(test);
  const start = await Effect.runPromise(payments.start(order));
  if (start.status !== "ready" || start.action.kind !== "hosted") throw new Error(start.status);
  const { checkoutId, action } = start;
  const notices: PaymentWebhook[] = [];
  await test.fetch(confirm(action.url, "pay"), async (event) => {
    notices.push(event);
    return notify(event);
  });

  // The replacement merchant cannot poll the original session.
  const replacement = makeTestPayments({ ...config, merchant: "New club" });
  const next = makePayments({ ...options, provider: replacement.provider });
  const lookup = { buyer: order.buyer, checkoutId };
  expect(await Effect.runPromise(next.status(lookup))).toEqual({
    checkoutId,
    status: "paid",
    fulfilment: "pending",
    refunded: 0,
  });
  await Effect.runPromise(next.drain());
  const [notice] = notices;
  if (!notice) throw new Error("Missing payment notification");
  expect(await notify(notice)).toBe(true);
  await Effect.runPromise(payments.drain());
  expect(orders).toMatchObject([
    {
      checkoutId,
      buyer: "guest:casey",
      amount: 1250,
      currency: "GBP",
      fulfilment: { kind: "order", reference: "cart-9" },
    },
  ]);
  expect(await Effect.runPromise(payments.status(lookup))).toMatchObject({
    status: "paid",
    fulfilment: "fulfilled",
  });
});

it("recovers a lost start reply and a payment completed after the tab closes without a webhook", async () => {
  const test = await setup({ settings: { loseStartReply: true, payment: "delayed" } });
  const { options, payments, orders, notify } = await shop(test);
  const pending = await Effect.runPromise(payments.start(order));
  if (pending.status !== "pending") throw new Error(pending.status);
  const recovered = await Effect.runPromise(payments.recover(order));
  if (recovered?.status !== "ready" || recovered.action.kind !== "hosted") {
    throw new Error("Expected a recovered checkout");
  }
  expect(recovered.checkoutId).toBe(pending.checkoutId);
  await test.fetch(confirm(recovered.action.url, "pay"), notify);
  expect(await Effect.runPromise(payments.recover(order))).toEqual(pending);
  const restarted = makeTestPayments(config);
  await restarted.drain(async () => {
    throw new Error("Delivery unavailable");
  });
  const resumed = makePayments({ ...options, provider: restarted.provider });
  await Effect.runPromise(resumed.drain());
  expect(orders).toMatchObject([{ checkoutId: pending.checkoutId, offer: "printed-map" }]);
  await restarted.drain(notify);
  await Effect.runPromise(resumed.drain());
  expect(await Effect.runPromise(resumed.recover(order))).toEqual({
    checkoutId: pending.checkoutId,
    status: "paid",
    fulfilment: "fulfilled",
    refunded: 0,
  });
});

it("rejects browser capabilities, tampered events and notices from other accounts", async () => {
  const { open, provider, fetch, notify, events } = await setup();
  const first = await open();
  const second = await open({ ...audio, checkoutId: crypto.randomUUID() });
  await fetch(confirm(first.url, "pay"), notify);
  await fetch(confirm(second.url, "cancel"), notify);
  const [paid, cancelled] = events;
  if (!paid || !cancelled) throw new Error("Missing payment notification");
  const { body, headers } = paid;
  expect(await provider.verify(body, headers)).toEqual({
    checkoutId: audio.checkoutId,
    sessionId: first.session.id,
  });
  expect(await provider.verify(body, new Headers())).toBeNull();
  expect(await provider.verify(body, cancelled.headers)).toBeNull();
  expect(await provider.verify(body + " ", headers)).toBeNull();
  expect(await provider.verify(first.url, headers)).toBeNull();
  const another = await setup({ merchant: "Another club" });
  const separate = await setup({ db: env.OTHER });
  expect(await another.provider.verify(body, headers)).toBeNull();
  expect(await separate.provider.verify(body, headers)).toBeNull();
});

it("retains a delayed notification until the Runtime accepts it, even across Worker restarts", async () => {
  const { open, provider, fetch, notify, events } = await setup({
    settings: { webhook: "delayed" },
  });
  const { url, session } = await open();
  await fetch(confirm(url, "pay"), notify);
  expect(events).toEqual([]);
  expect((await provider.read(audio, session.id)).status).toBe("paid");
  await makeTestPayments(config).drain(async () => false);
  await makeTestPayments(config).drain(notify);
  const [notice] = events;
  if (!notice) throw new Error("Missing delayed notification");
  expect(await provider.verify(notice.body, notice.headers)).toEqual({
    checkoutId: audio.checkoutId,
    sessionId: session.id,
  });
  const restarted = await setup();
  await restarted.drain(restarted.notify);
  expect(restarted.events).toEqual([]);
});

it("still returns the buyer to the Site if the webhook handler fails before accepting the event", async () => {
  const { open, fetch, notify, events, provider } = await setup();
  const { session, url } = await open();
  const response = await fetch(confirm(url, "pay"), () => {
    throw new Error("The Runtime could not start the handler");
  });
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe(audio.returnUrl);
  await makeTestPayments(config).drain(notify);
  const [event] = events;
  if (!event) throw new Error("Missing retried notification");
  expect(await provider.verify(event.body, event.headers)).toEqual({
    checkoutId: audio.checkoutId,
    sessionId: session.id,
  });
});

it("reports cumulative refunds after restoring a lost reply from the private R2 history", async () => {
  const test = await setup({ settings: { refund: "lose-reply" } });
  const { payments, options, notify } = await shop(test);
  const sale = await Effect.runPromise(payments.start(order));
  if (sale.status !== "ready" || sale.action.kind !== "hosted") throw new Error(sale.status);
  const { checkoutId } = sale;
  await test.fetch(confirm(sale.action.url, "pay"), notify);
  const partial = { checkoutId, amount: 300, idempotencyKey: "partial" };
  expect(await Effect.runPromise(payments.refund(partial))).toEqual({
    status: "pending",
    refunded: 0,
  });

  const changes: RefundedCheckout[] = [];
  const restored = makePayments({
    ...options,
    db: env.OTHER,
    provider: makeTestPayments(config).provider,
    onRefund: (refund) =>
      Effect.sync(() => {
        changes.push(refund);
      }),
  });
  await Effect.runPromise(restored.initialize());
  await Effect.runPromise(restored.recover(order));
  await Effect.runPromise(restored.drain());
  expect(await Effect.runPromise(restored.refund(partial))).toEqual({
    status: "succeeded",
    refunded: 300,
  });
  expect(
    await Effect.runPromise(
      restored.refund({ checkoutId, amount: 950, idempotencyKey: "balance" }),
    ),
  ).toEqual({ status: "succeeded", refunded: 1250 });
  await Effect.runPromise(restored.drain());
  expect(changes).toMatchObject([
    { checkoutId, refunded: 300 },
    { checkoutId, refunded: 1250 },
  ]);
});
