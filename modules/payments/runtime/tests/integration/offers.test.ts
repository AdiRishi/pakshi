import { expect, it } from "@effect/vitest";
import type { PaymentRequest } from "@pakshi/payment-service";
import type { Json } from "@pakshi/runtime";
import { Merchant, RefundingMerchant } from "@repo/store-fixture";
import { env } from "cloudflare:workers";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import { orderFor, shop } from "../basket.ts";
import {
  access,
  buyer,
  contact,
  customers,
  map,
  membership,
  ready,
  recording,
  storefront,
  subscriptions,
} from "../storefront.ts";

const january = 1_735_689_600_000;
const february = 1_738_368_000_000;
const march = 1_740_787_200_000;

it.effect("a guest collects an offer under the terms they bought, after a release drops it", () =>
  Effect.gen(function* () {
    const { checkout, merchant, deploy } = yield* storefront({
      tax: { mode: "exclusive", rates: { standard: 1000 } },
    });
    const { orders } = checkout;
    const { checkoutId } = yield* ready(
      checkout.start({ ...map, buyer: "guest:harbour", contact }),
    );
    expect(merchant.session(checkoutId).request).toMatchObject({
      title: "Printed map",
      email: "asha@walks.example",
      amount: 550,
    });
    const later = yield* deploy({ offers: {}, tax: { mode: "inclusive", rates: {} } });
    merchant.pay(checkoutId);
    yield* later.drain();
    expect(yield* orderFor(orders, checkoutId)).toMatchObject({
      status: "placed",
      number: 1,
      contact,
      stockReturn: null,
      amount: 550,
      terms: {
        delivery: { kind: "collection", label: "Clock tower" },
        subtotal: 500,
        tax: 50,
        taxMode: "exclusive",
        stockedBy: null,
        lines: [{ kind: "physical", title: "Printed map", quantity: 1, tax: 50, total: 550 }],
      },
    });
    yield* later.refund({ checkoutId, idempotencyKey: "refund", amount: 550 });
    yield* later.drain();
    expect(yield* orderFor(orders, checkoutId)).toMatchObject({
      status: "cancelled",
      refunded: 550,
      stockReturn: null,
    });
  }),
);

it.effect("concurrent starts leave one payable session and a retry gets its original action", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const input = recording;
    const calls = Array.from({ length: 8 }, () => checkout.start(input));
    const replies = yield* Effect.all(calls, { concurrency: "unbounded" });
    const result = yield* ready(checkout.start(input));
    expect(merchant.sessions.size).toBe(1);
    for (const reply of replies) {
      if (reply.status === "ready") expect(reply).toEqual(result);
      else expect(reply).toEqual({ status: "pending", checkoutId: result.checkoutId });
    }
  }),
);

it.effect("a scheduled check leaves a new purchase to the buyer who is opening it", () =>
  Effect.gen(function* () {
    const reached = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    class Slow extends RefundingMerchant {
      asked = 0;
      override async start(request: PaymentRequest) {
        this.asked++;
        reached.resolve();
        await finish.promise;
        return super.start(request);
      }
    }
    const merchant = new Slow();
    const { checkout } = yield* storefront({ merchant });
    const buying = yield* Effect.forkChild(checkout.start(recording));
    yield* Effect.promise(() => reached.promise);
    const [row] = yield* Effect.promise(
      async () =>
        (await env.DB.prepare("SELECT checkout_id AS checkoutId FROM payments_checkouts").all())
          .results,
    );
    yield* checkout.checkNow(String(row?.checkoutId));
    expect(merchant.asked).toBe(1);
    finish.resolve();
    expect((yield* Fiber.join(buying)).status).toBe("ready");
    expect(merchant.sessions.size).toBe(1);
  }),
);

it.effect("a key names one purchase, and only its buyer can find it", () =>
  Effect.gen(function* () {
    const { checkout } = yield* storefront();
    const input = recording;
    const original = yield* ready(checkout.start(input));
    const stranger = { ...recording, buyer: "user:sally", recipient: "sally" };
    const { checkoutId } = original;
    expect(yield* checkout.status({ buyer: stranger.buyer, checkoutId })).toBeNull();
    const key = { buyer, idempotencyKey: recording.idempotencyKey };
    expect(yield* checkout.recover({ ...key, buyer: stranger.buyer })).toBeNull();
    expect(yield* checkout.cancel({ ...key, buyer: stranger.buyer })).toBeNull();
    for (const change of [{ offer: "beach" }, { presentation: "embedded" }])
      expect(yield* checkout.start({ ...input, ...change })).toEqual({ status: "conflict" });
    expect(yield* checkout.start(input)).toEqual(original);
    expect(yield* checkout.recover(key)).toEqual(original);
    expect((yield* ready(checkout.start(stranger))).checkoutId).not.toBe(checkoutId);
  }),
);

it.effect("an offer needs exactly the person it is for before a payment opens", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const { recipient, ...unnamed } = recording;
    const { subscriber, ...unheld } = membership;
    for (const input of [
      unnamed,
      unheld,
      { ...recording, offer: "museum" },
      { ...recording, subscriber },
      { ...membership, recipient },
      { ...map, recipient },
      { ...recording, agreementId: "pass" },
      { ...membership, agreementId: "missing" },
    ])
      expect(yield* checkout.start(input)).toEqual({ status: "invalid" });
    for (const input of [
      { ...recording, recipient: "sally" },
      { ...membership, subscriber: "sally" },
      { ...recording, buyer: "guest:harbour" },
    ])
      expect(yield* checkout.start(input)).toEqual({ status: "forbidden" });
    expect(merchant.sessions.size).toBe(0);
  }),
);

it.effect("a guest leaves a name and an address before paying, and can correct a typo", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const guest = { ...map, buyer: "guest:harbour" };
    expect(yield* checkout.start(guest)).toEqual({ status: "incomplete" });
    // Stripe refuses both of these, and with them the whole sale.
    for (const email of ["asha@walks", '"asha rao"@walks.example'])
      expect(yield* checkout.start({ ...guest, contact: { ...contact, email } })).toEqual({
        status: "invalid",
      });
    expect(merchant.sessions.size).toBe(0);

    const typo = { ...contact, email: "aha@walks.example" };
    yield* ready(checkout.start({ ...guest, contact: typo }));
    expect(yield* checkout.start({ ...guest, contact })).toEqual({ status: "conflict" });
    expect(yield* checkout.cancel({ buyer: guest.buyer, idempotencyKey: "map" })).toMatchObject({
      status: "expired",
    });
    yield* ready(checkout.start({ ...guest, contact, idempotencyKey: "again" }));
  }),
);

it.effect("an offer sold beside a shop never touches the shop's stock", () =>
  Effect.gen(function* () {
    const { checkout, merchant, commerce, orders } = yield* shop();
    const { checkoutId } = yield* ready(checkout.start(map));
    merchant.pay(checkoutId);
    yield* checkout.drain();
    yield* checkout.refund({ checkoutId, idempotencyKey: "refund", amount: 500 });
    yield* checkout.drain();
    expect(yield* orderFor(orders, checkoutId)).toMatchObject({
      status: "cancelled",
      stockReturn: null,
    });
    expect((yield* commerce.staff.overview()).stock).toMatchObject([{ onHand: 5, held: 0 }]);
  }),
);

it.effect("an offer the merchant can't charge for opens nothing", () =>
  Effect.gen(function* () {
    class Unsupported extends RefundingMerchant {
      override readonly capabilities = [];
    }
    const { checkout } = yield* storefront({ merchant: new Unsupported() });
    expect(yield* checkout.start(map)).toEqual({ status: "unsupported" });
    expect(yield* checkout.recover({ buyer, idempotencyKey: map.idempotencyKey })).toBeNull();
  }),
);

it.effect("staff can find what a signed-in customer bought, even if nobody receives access", () =>
  Effect.gen(function* () {
    const { checkout } = yield* storefront();
    const customerId = yield* customers.resolve("kim");
    const { checkoutId } = yield* ready(checkout.start(map));
    yield* ready(checkout.start({ ...map, buyer: "guest:other", contact }));
    expect((yield* checkout.staff("list", { q: customerId })).items).toMatchObject([
      { checkoutId },
    ]);
  }),
);

it.effect("a paid sale waits for a module that was switched off, then completes", () =>
  Effect.gen(function* () {
    const { checkout, merchant, deploy } = yield* storefront();
    const without = yield* deploy({ features: ["customers", "orders"], offers: {} });
    // The buyer still has a page of the release before.
    const { checkoutId } = yield* ready(checkout.start(recording));
    merchant.pay(checkoutId);
    yield* TestClock.adjust("1 minute");
    yield* without.drain();
    yield* without.giveUp();
    expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({
      status: "paid",
      fulfilment: "pending",
    });
    expect(yield* checkout.get(checkoutId)).toMatchObject({ delivery: "pending" });
    yield* TestClock.adjust("1 hour");
    yield* checkout.drain();
    expect(yield* access.has("kim", "harbour-loop")).toBe(true);
  }),
);

it.effect("a lost reply recovers the original session from its original merchant", () =>
  Effect.gen(function* () {
    const { checkout, merchant, deploy } = yield* storefront();
    const input = { ...recording, presentation: "embedded" };
    const key = { buyer, idempotencyKey: recording.idempotencyKey };
    merchant.loseReply = true;
    const pending = yield* checkout.start(input);
    if (pending.status !== "pending") throw new Error(pending.status);
    const { checkoutId } = pending;
    const original = merchant.session(checkoutId).current;
    if (original.status !== "open") throw new Error(original.status);
    merchant.unavailable = true;
    const next = new Merchant("new-merchant");
    const later = yield* deploy({ merchants: [next, merchant] });
    expect(yield* later.start(input)).toEqual(pending);
    expect(yield* later.recover(key)).toEqual(pending);
    merchant.unavailable = false;
    expect(yield* later.recover(key)).toEqual({
      status: "ready",
      checkoutId,
      action: original.action,
    });
    expect(merchant.sessions.size).toBe(1);
    expect(next.sessions.size).toBe(0);
  }),
);

it.effect("an expired purchase cannot reopen on a retry, and a new key can", () =>
  Effect.gen(function* () {
    const { checkout, merchant } = yield* storefront();
    const input = recording;
    const { checkoutId } = yield* ready(checkout.start(input));
    merchant.close(checkoutId);
    expect(yield* checkout.start(input)).toEqual({ checkoutId, status: "expired" });
    expect(yield* checkout.start(input)).toEqual({ checkoutId, status: "expired" });
    const next = yield* ready(checkout.start({ ...input, idempotencyKey: "next" }));
    expect(next.checkoutId).not.toBe(checkoutId);
  }),
);

it.effect("a failed journal leaves the listener access and hears about the same sale again", () =>
  Effect.gen(function* () {
    let open = false;
    const heard: Json[] = [];
    const { checkout, merchant } = yield* storefront({
      async onPaid(event) {
        if (!open) throw new Error("The journal is closed.");
        heard.push(event);
      },
    });
    const { checkoutId } = yield* ready(checkout.start(recording));
    expect(yield* access.has("kim", "harbour-loop")).toBe(false);
    merchant.pay(checkoutId);
    yield* checkout.webhook(merchant.notice(checkoutId));
    yield* checkout.drain();
    yield* checkout.drain();
    expect(yield* checkout.status({ buyer, checkoutId })).toEqual({
      checkoutId,
      status: "paid",
      fulfilment: "fulfilled",
      refunded: 0,
    });
    expect(yield* access.resources("kim")).toEqual(new Set(["harbour-loop"]));
    open = true;
    yield* checkout.drain();
    yield* checkout.drain();
    expect(heard).toEqual([
      {
        id: expect.stringContaining(checkoutId),
        attempt: 1,
        payload: {
          checkout: {
            id: checkoutId,
            recipientId: "kim",
            contact: { name: "kim", email: "kim@walks.example" },
            order: null,
            resources: ["harbour-loop"],
            items: [{ offer: "audio", quantity: 1 }],
          },
        },
      },
    ]);
  }),
);

it.effect("a sale that was refunded before it was delivered is never announced", () =>
  Effect.gen(function* () {
    const heard: Json[] = [];
    const { checkout, merchant } = yield* storefront({
      onPaid: async (event) => void heard.push(event),
    });
    const buy = Effect.fnUntraced(function* (idempotencyKey: string) {
      const { checkoutId } = yield* ready(checkout.start({ ...recording, idempotencyKey }));
      merchant.pay(checkoutId);
      yield* checkout.status({ buyer, checkoutId });
      return checkoutId;
    });
    const refunded = yield* buy("refunded");
    yield* checkout.refund({ checkoutId: refunded, amount: 800, idempotencyKey: "refund" });
    yield* checkout.drain();
    const kept = yield* buy("kept");
    yield* checkout.drain();
    expect(heard).toMatchObject([{ payload: { checkout: { id: kept } } }]);
  }),
);

it.effect("a prepaid renewal extends only its own agreement and can be refunded alone", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(january);
    const { checkout, merchant } = yield* storefront();
    const pass = membership;
    const first = yield* ready(checkout.start(pass));
    const single = yield* ready(checkout.start(recording));
    yield* TestClock.adjust("20 minutes");
    expect(yield* checkout.start(pass)).toEqual(first);
    for (const { checkoutId } of [first, single]) {
      merchant.pay(checkoutId);
      yield* checkout.webhook(merchant.notice(checkoutId));
    }
    yield* checkout.drain();
    const agreementId = first.checkoutId;
    expect(yield* subscriptions.get("kim", agreementId)).toMatchObject({
      status: "active",
      startsAt: january,
      endsAt: february,
    });
    expect(yield* access.resources("kim")).toEqual(new Set(["harbour-loop", "headland"]));

    const renewal = { ...pass, agreementId, idempotencyKey: "renewal" };
    const stranger = { ...renewal, buyer: "user:sally", subscriber: "sally" };
    expect(yield* checkout.start(stranger)).toEqual({ status: "invalid" });
    const { checkoutId } = yield* ready(checkout.start(renewal));
    merchant.pay(checkoutId);
    yield* checkout.drain();
    yield* TestClock.setTime(february);
    expect(yield* subscriptions.list("kim")).toMatchObject([
      { status: "active", agreementId, startsAt: february, endsAt: march },
    ]);
    yield* checkout.refund({ checkoutId, amount: 1000, idempotencyKey: "credit" });
    yield* checkout.drain();
    expect(yield* access.has("kim", "headland")).toBe(true);
    yield* checkout.refund({ checkoutId, amount: 500, idempotencyKey: "final" });
    yield* checkout.drain();
    expect(yield* subscriptions.get("kim", agreementId)).toMatchObject({ status: "refunded" });
    expect(yield* access.resources("kim")).toEqual(new Set(["harbour-loop"]));
  }),
);

it.effect("ending a pass honours a renewal already opened and refuses the next month", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(january);
    const { checkout, merchant } = yield* storefront();
    const pass = membership;
    const { checkoutId: agreementId } = yield* ready(checkout.start(pass));
    merchant.pay(agreementId);
    yield* checkout.drain();
    const renewal = { ...pass, agreementId, idempotencyKey: "renewal" };
    const payment = yield* ready(checkout.start(renewal));
    yield* TestClock.adjust("1 minute");
    yield* subscriptions.cancelAtPeriodEnd("kim", agreementId);
    merchant.pay(payment.checkoutId);
    yield* checkout.drain();
    expect(yield* checkout.start(renewal)).toMatchObject({
      status: "paid",
      fulfilment: "fulfilled",
    });
    expect(yield* subscriptions.get("kim", agreementId)).toMatchObject({
      renews: false,
      endsAt: february,
      paidThrough: march,
    });
    expect(yield* checkout.start({ ...renewal, idempotencyKey: "later" })).toEqual({
      status: "invalid",
    });
    yield* TestClock.setTime(february);
    expect(yield* access.has("kim", "headland")).toBe(true);
    yield* TestClock.setTime(march);
    expect(yield* access.has("kim", "headland")).toBe(false);
  }),
);

it.effect("two tabs cannot open separate charges for the same renewal period", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(january);
    const { checkout, merchant } = yield* storefront();
    const pass = membership;
    const { checkoutId: agreementId } = yield* ready(checkout.start(pass));
    merchant.pay(agreementId);
    yield* checkout.drain();
    const renew = (idempotencyKey: string) =>
      checkout.start({ ...pass, agreementId, idempotencyKey });
    const results = yield* Effect.forEach(["left-tab", "right-tab"], renew, { concurrency: 2 });
    expect(results.map((result) => result.status).sort()).toEqual(["conflict", "ready"]);
    const open = results.find((result) => result.status === "ready");
    if (!open) throw new Error("No active renewal");
    expect(yield* renew("third-tab")).toEqual({ status: "conflict" });

    yield* checkout.cancel({ buyer, idempotencyKey: "left-tab" });
    yield* checkout.cancel({ buyer, idempotencyKey: "right-tab" });
    const active = yield* ready(renew("retry"));
    merchant.pay(active.checkoutId);
    yield* checkout.drain();
    yield* TestClock.setTime(february);
    expect(yield* subscriptions.get("kim", agreementId)).toMatchObject({
      status: "active",
      startsAt: february,
      endsAt: march,
    });
    const { checkoutId } = active;
    yield* checkout.refund({ checkoutId, amount: 1500, idempotencyKey: "all" });
    yield* checkout.drain();
    yield* TestClock.setTime(january);
    expect((yield* renew("after-refund")).status).toBe("ready");
  }),
);

it.effect(
  "paying a cancelled renewal after its replacement can be refunded and adds no second period",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(january);
      const { checkout, merchant } = yield* storefront();
      const pass = membership;
      const { checkoutId: agreementId } = yield* ready(checkout.start(pass));
      merchant.pay(agreementId);
      yield* checkout.drain();
      const renew = (idempotencyKey: string) =>
        ready(checkout.start({ ...pass, agreementId, idempotencyKey }));
      const first = yield* renew("first");
      yield* checkout.cancel({ buyer, idempotencyKey: "first" });
      const second = yield* renew("second");
      for (const { checkoutId } of [second, first]) {
        merchant.pay(checkoutId);
        yield* checkout.webhook(merchant.notice(checkoutId));
        yield* checkout.drain();
      }
      const { checkoutId } = first;
      expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({
        status: "paid",
        fulfilment: "pending",
      });
      yield* checkout.refund({ checkoutId, amount: 1500, idempotencyKey: "extra" });
      yield* checkout.drain();
      yield* TestClock.setTime(february);
      expect(yield* subscriptions.get("kim", agreementId)).toMatchObject({
        status: "active",
        startsAt: february,
        paidThrough: march,
      });
    }),
);

it.effect("delivering one buyer's purchase leaves other open checkouts alone", () =>
  Effect.gen(function* () {
    let reads = 0;
    class Counting extends RefundingMerchant {
      override read(request: PaymentRequest, sessionId: string) {
        reads++;
        return super.read(request, sessionId);
      }
    }
    const provider = new Counting();
    const { checkout } = yield* storefront({ merchant: provider });
    yield* ready(checkout.start({ ...recording, idempotencyKey: "someone-else" }));
    const { checkoutId } = yield* ready(checkout.start(recording));
    provider.pay(checkoutId);
    yield* checkout.status({ buyer, checkoutId });
    reads = 0;
    yield* checkout.work();
    expect(yield* access.has("kim", "harbour-loop")).toBe(true);
    expect(reads).toBe(0);
  }),
);
