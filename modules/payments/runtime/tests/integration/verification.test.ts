import { expect, it } from "@effect/vitest";
import type { PaymentRequest } from "@pakshi/payment-service";
import { Merchant, RefundingMerchant } from "@repo/store-fixture";
import { env } from "cloudflare:workers";
import { Effect, Fiber } from "effect";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vitest";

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

it.effect("a charge arriving while checkout opens wins over the delayed response", () =>
  Effect.gen(function* () {
    const started = Promise.withResolvers<string>();
    const resume = Promise.withResolvers<void>();
    class SlowMerchant extends RefundingMerchant {
      override async start(request: PaymentRequest) {
        const response = await super.start(request);
        started.resolve(request.checkoutId);
        await resume.promise;
        return response;
      }
    }
    const provider = new SlowMerchant();
    const { checkout } = yield* storefront({ merchant: provider });
    const opening = yield* Effect.forkChild(checkout.start(recording));
    const checkoutId = yield* Effect.promise(() => started.promise);
    provider.pay(checkoutId, "while-opening");
    const event = provider.notice(checkoutId);
    const notices = yield* Effect.all([checkout.webhook(event), checkout.webhook(event)], {
      concurrency: "unbounded",
    });
    expect(notices).toEqual([true, true]);
    yield* checkout.work();
    resume.resolve();
    expect(yield* Fiber.join(opening)).toMatchObject({ status: "paid", checkoutId });
    yield* checkout.drain();
    expect(yield* checkout.get(checkoutId)).toMatchObject({
      paymentId: "while-opening",
      delivery: "done",
    });
    expect(provider.sessions.size).toBe(1);
  }),
);

it.effect("the same payment ID on two merchant accounts identifies separate charges", () =>
  Effect.gen(function* () {
    const { merchant, deploy, input, checkoutId } = yield* opened;
    const next = new Merchant("other-account");
    const switched = yield* deploy({ merchants: [next, merchant] });
    const second = yield* ready(
      switched.start({ ...input, offer: "beach", idempotencyKey: "after-switch" }),
    );
    merchant.pay(checkoutId, "charge-1");
    next.pay(second.checkoutId, "charge-1");
    expect(yield* switched.webhook(merchant.notice(checkoutId))).toBe(true);
    expect(yield* switched.webhook(next.notice(second.checkoutId))).toBe(true);
    yield* switched.drain();
    expect(yield* access.resources("kim")).toEqual(new Set(["harbour-loop", "beach"]));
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

it.effect("genuine notices about the merchant's other sales are accepted and change nothing", () =>
  Effect.gen(function* () {
    const { checkout, merchant, checkoutId } = yield* opened;
    for (const notice of [
      { checkoutId: crypto.randomUUID(), sessionId: "till" },
      { sessionId: "till" },
      { paymentId: "till" },
      "unrelated",
    ] as const)
      expect(yield* checkout.webhook(merchant.announce(notice))).toBe(true);
    yield* checkout.work();
    expect(checkout.queued("read-notice")).toBe(0);
    expect(yield* checkout.get(checkoutId)).toMatchObject({ status: "pending" });
  }),
);

it.effect("a notice that names only the session finds its checkout", () =>
  Effect.gen(function* () {
    const { checkout, merchant, checkoutId } = yield* opened;
    merchant.pay(checkoutId);
    const { id: sessionId } = merchant.session(checkoutId).current;
    expect(yield* checkout.webhook(merchant.announce({ sessionId }))).toBe(true);
    yield* checkout.work();
    expect(yield* checkout.get(checkoutId)).toMatchObject({ status: "paid" });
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

it.effect("a notice that a stranger made up is tried once, and nothing of it is kept", () =>
  Effect.gen(function* () {
    const merchant = new Encrypting();
    const { checkout } = yield* storefront({ merchant });
    const { checkoutId } = yield* ready(checkout.start(recording));
    merchant.pay(checkoutId);
    const log = vi.spyOn(console, "error").mockReturnValue();
    const { provider } = merchant;
    const send = (body: string) => checkout.webhook({ provider, body, headers: new Headers() });
    expect(yield* send("stranger-1")).toBe(true);
    yield* checkout.work();
    merchant.unavailable = true;
    expect(yield* send("stranger-2")).toBe(true);
    // The genuine one that arrives now is lost too.
    expect(yield* checkout.webhook(merchant.notice(checkoutId))).toBe(true);
    yield* checkout.work();
    expect(merchant.decrypted).toBe(3);
    expect(checkout.queued("read-notice")).toBe(0);
    const kept = yield* Effect.promise(() =>
      env.DB.prepare(
        "SELECT payload FROM jobs_failures UNION ALL SELECT payload FROM jobs_saved WHERE name = 'read-notice'",
      ).all(),
    );
    expect(kept.results).toEqual([]);
    expect(log).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(log.mock.calls)).not.toContain("stranger");
    log.mockRestore();

    merchant.unavailable = false;
    yield* TestClock.adjust("1 hour");
    yield* checkout.drain();
    expect(yield* checkout.get(checkoutId)).toMatchObject({ status: "paid" });
  }),
);

it.effect("one sender can only post so many notices that nobody signed", () =>
  Effect.gen(function* () {
    const signing = new RefundingMerchant("signed");
    const { checkout } = yield* storefront({ merchants: [new Encrypting("sealed"), signing] });
    const post = Effect.fnUntraced(function* (provider: string, address: string) {
      const request = new Request("https://staff.walks.example/webhooks/payments/" + provider, {
        method: "POST",
        body: "made up",
        headers: { "CF-Connecting-IP": address },
      });
      return (yield* checkout.visit(request)).status;
    });
    // An IPv6 sender can choose the last four groups.
    const answers = yield* Effect.forEach(Array(30).keys(), (n) =>
      post("sealed", "2001:db8:0:7::" + n),
    );
    expect(answers[0]).toBe(200);
    expect(answers.at(-1)).toBe(429);
    expect(checkout.queued("read-notice")).toBeLessThan(30);
    expect(yield* post("sealed", "2001:db8:0:8::1")).toBe(200);

    const { provider, body, headers } = signing.announce({ paymentId: "till" });
    headers.set("CF-Connecting-IP", "2001:db8:0:7::1");
    for (let n = 0; n < 30; n++)
      expect(yield* checkout.webhook({ provider, body, headers })).toBe(true);
  }),
);
