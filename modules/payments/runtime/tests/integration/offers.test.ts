import { expect, it } from "@effect/vitest";
import { Merchant } from "@repo/store-fixture";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { orderFor } from "../basket.ts";
import {
  access,
  buyer,
  contact,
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
