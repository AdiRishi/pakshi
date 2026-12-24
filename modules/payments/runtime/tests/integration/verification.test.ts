import { expect, it } from "@effect/vitest";
import { Merchant, RefundingMerchant } from "@repo/store-fixture";
import { Effect } from "effect";
import * as TestClock from "effect/testing/TestClock";

import { access, buyer, ready, recording, storefront } from "../storefront.ts";

const opened = Effect.gen(function* () {
  const { checkout, merchant, deploy } = yield* storefront();
  const input = recording;
  const { checkoutId } = yield* ready(checkout.start(input));
  return { checkout, merchant, deploy, input, checkoutId };
});

it.effect("only the recorded merchant can verify a late notice for the saved recipient", () =>
  Effect.gen(function* () {
    const { checkout, merchant, deploy, input, checkoutId } = yield* opened;
    const current = new Merchant("second");
    const later = yield* deploy({ merchants: [current, merchant] });
    yield* TestClock.adjust("36 hours");
    merchant.pay(checkoutId, "charge-1");
    const notice = merchant.notice(checkoutId);
    const { id } = merchant.session(checkoutId).current;
    for (const forged of [
      { ...notice, body: notice.body.trim() },
      { ...notice, headers: new Headers() },
    ])
      expect(yield* later.webhook(forged)).toBe(false);
    for (const other of [
      current.notice(checkoutId, id),
      merchant.notice(checkoutId, "other-session"),
    ])
      expect(yield* later.webhook(other)).toBe(true);
    yield* later.work();
    expect(later.queued("read-notice")).toBe(0);
    expect(yield* later.get(checkoutId)).toMatchObject({ status: "pending" });
    expect(yield* later.webhook(notice)).toBe(true);
    const paid = { checkoutId, status: "paid", refunded: 0 };
    expect(yield* later.status({ checkoutId, buyer })).toEqual({ ...paid, fulfilment: "pending" });
    expect(yield* access.resources("kim")).toEqual(new Set());

    yield* Effect.all([later.drain(), checkout.drain()], { concurrency: "unbounded" });
    expect(yield* access.resources("kim")).toEqual(new Set(["harbour-loop"]));
    const session = merchant.session(checkoutId);
    session.current = { ...session.current, status: "pending" };
    expect(yield* later.webhook(notice)).toBe(true);
    expect(yield* later.webhook(merchant.notice(checkoutId))).toBe(true);
    expect(yield* later.start(input)).toEqual({ ...paid, fulfilment: "fulfilled" });
    expect(current.sessions.size).toBe(0);
  }),
);

it.effect("no route accepts a charge with a mismatched reference or amount", () =>
  Effect.gen(function* () {
    const { checkout, merchant, checkoutId } = yield* opened;
    merchant.pay(checkoutId);
    const session = merchant.session(checkoutId);
    const paid = session.current;
    const notice = merchant.notice(checkoutId);
    for (const change of [
      { amount: 799 },
      { currency: "EUR" },
      { checkoutId: "different" },
      { id: "wrong-session" },
    ]) {
      session.current = { ...paid, ...change };
      expect(yield* checkout.webhook(notice)).toBe(true);
      expect(yield* checkout.status({ checkoutId, buyer })).toEqual({
        checkoutId,
        status: "pending",
      });
      yield* checkout.drain();
      expect(yield* access.resources("kim")).toEqual(new Set());
    }
    session.current = paid;
    yield* checkout.drain();
    expect(checkout.queued("read-notice")).toBe(0);
    expect(yield* access.has("kim", "harbour-loop")).toBe(true);
  }),
);

it.effect("one verified charge cannot satisfy two checkouts on the same account", () =>
  Effect.gen(function* () {
    const { checkout, merchant, input, checkoutId } = yield* opened;
    const second = yield* ready(
      checkout.start({ ...input, offer: "beach", idempotencyKey: "another" }),
    );
    merchant.pay(checkoutId, "charge-1");
    merchant.pay(second.checkoutId, "charge-1");
    expect(yield* checkout.webhook(merchant.notice(checkoutId))).toBe(true);
    yield* checkout.webhook(merchant.notice(second.checkoutId));
    yield* checkout.drain();
    expect(checkout.queued("read-notice")).toBe(1);
    expect(yield* access.resources("kim")).toEqual(new Set(["harbour-loop"]));
    expect(yield* checkout.status({ checkoutId: second.checkoutId, buyer })).toEqual({
      checkoutId: second.checkoutId,
      status: "pending",
    });
  }),
);

it.effect(
  "a notice that arrives while the merchant is down is accepted, and pays once it is back",
  () =>
    Effect.gen(function* () {
      const { checkout, merchant } = yield* storefront();
      const { checkoutId } = yield* ready(checkout.start(recording));
      merchant.pay(checkoutId);
      merchant.unavailable = true;
      expect(yield* checkout.webhook(merchant.notice(checkoutId))).toBe(true);
      yield* checkout.work();
      expect(yield* checkout.get(checkoutId)).toMatchObject({ status: "pending" });
      merchant.unavailable = false;
      yield* checkout.work();
      expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({
        status: "paid",
        fulfilment: "fulfilled",
      });
    }),
);

/** Only this merchant can read its notices, so anyone can make one up. */
class Encrypting extends RefundingMerchant {
  readonly acknowledgement = "success";
  decrypted = 0;
  override verify = async (encrypted: string) => ({ encrypted });
  async decrypt(encrypted: string) {
    this.decrypted++;
    if (this.unavailable) throw new Error("The merchant is down: " + encrypted);
    const notice = this.notices.get(encrypted);
    return notice && notice !== "unrelated" ? notice : null;
  }
}

it.effect("a merchant that encrypts its notices is asked to decrypt them after the answer", () =>
  Effect.gen(function* () {
    const merchant = new Encrypting();
    const { checkout } = yield* storefront({ merchant });
    const { checkoutId } = yield* ready(checkout.start(recording));
    merchant.pay(checkoutId);
    const { provider, ...notice } = merchant.notice(checkoutId);
    const address = "https://staff.walks.example/webhooks/payments/" + provider;
    const answer = yield* checkout.visit(new Request(address, { method: "POST", ...notice }));
    expect([answer.status, yield* Effect.promise(() => answer.text())]).toEqual([200, "success"]);
    expect(merchant.decrypted).toBe(0);
    yield* checkout.work();
    expect(yield* checkout.get(checkoutId)).toMatchObject({ status: "paid" });
  }),
);
