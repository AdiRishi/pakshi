import {
  makeCheckout,
  type CheckoutOptions,
  type Orders,
  type PaymentWebhook,
} from "@pakshi/payments-runtime";
import { env } from "cloudflare:workers";
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";

import { makeTestPayments } from "../../src/index.ts";
import { audio, config, confirm, setup } from "../fixture.ts";

const order = { buyer: "guest:casey", idempotencyKey: "map-purchase", offer: "printed-map" };

async function shop(test: ReturnType<typeof makeTestPayments>) {
  const placed: Parameters<Orders["fulfil"]>[0][] = [];
  const refunds: Parameters<Orders["onRefund"]>[0][] = [];
  const options = {
    db: env.DB,
    provider: test.provider,
    returnOrigin: "https://walks.example/orders",
    tax: { mode: "inclusive", rates: { zero: 0 } },
    offers: {
      "printed-map": {
        title: "Printed map",
        amount: 1250,
        currency: "GBP",
        taxClass: "zero",
        fulfilment: { kind: "order", collection: "Clock tower" },
      },
    },
    orders: {
      fulfil: (paid) =>
        Effect.sync(() => {
          placed.push(paid);
          return paid.checkoutId;
        }),
      onRefund: (refund) =>
        Effect.sync(() => {
          refunds.push(refund);
        }),
      drain: () => Effect.void,
    },
  } satisfies CheckoutOptions;
  const payments = makeCheckout(options);
  await Effect.runPromise(payments.initialize());
  const notify = (event: PaymentWebhook) => Effect.runPromise(payments.webhook(event));
  return { payments, options, notify, placed, refunds };
}

it("settles through the verified webhook before the buyer returns and fulfils one order across retries", async () => {
  const test = await setup();
  const { payments, options, placed, notify } = await shop(test);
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
  const next = makeCheckout({ ...options, provider: replacement.provider });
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
  expect(placed).toMatchObject([
    {
      checkoutId,
      buyer: "guest:casey",
      amount: 1250,
      currency: "GBP",
      terms: { lines: [{ title: "Printed map" }] },
    },
  ]);
  expect(await Effect.runPromise(payments.status(lookup))).toMatchObject({
    status: "paid",
    fulfilment: "fulfilled",
  });
});

it("recovers a lost start reply and a payment completed after the tab closes without a webhook", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const test = await setup({ settings: { loseStartReply: true, payment: "delayed" } });
  const { options, payments, placed, notify } = await shop(test);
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
  const resumed = makeCheckout({ ...options, provider: restarted.provider });
  vi.setSystemTime(Date.now() + 60_000);
  await Effect.runPromise(resumed.drain());
  expect(placed).toMatchObject([{ checkoutId: pending.checkoutId }]);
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

it("reports cumulative refunds after a lost reply", async () => {
  const test = await setup({ settings: { refund: "lose-reply" } });
  const { payments, options, notify, refunds } = await shop(test);
  const sale = await Effect.runPromise(payments.start(order));
  if (sale.status !== "ready" || sale.action.kind !== "hosted") throw new Error(sale.status);
  const { checkoutId } = sale;
  await test.fetch(confirm(sale.action.url, "pay"), notify);
  const partial = { checkoutId, amount: 300, idempotencyKey: "partial" };
  expect(await Effect.runPromise(payments.refund(partial))).toEqual({
    status: "pending",
    refunded: 0,
  });

  const { provider } = makeTestPayments(config);
  const later = makeCheckout({ ...options, provider });
  expect(await Effect.runPromise(later.refund(partial))).toEqual({
    status: "succeeded",
    refunded: 300,
  });
  await Effect.runPromise(later.drain());
  expect(
    await Effect.runPromise(later.refund({ checkoutId, amount: 950, idempotencyKey: "balance" })),
  ).toEqual({ status: "succeeded", refunded: 1250 });
  await Effect.runPromise(later.drain());
  expect(refunds).toMatchObject([
    { checkoutId, refunded: 300 },
    { checkoutId, refunded: 1250 },
  ]);
});
