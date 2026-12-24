import { expect, it } from "@effect/vitest";
import type { Purchase } from "@pakshi/access-service";
import customers from "@pakshi/customers-runtime";
import { auth, openModules } from "@repo/module-fixture";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as TestClock from "effect/testing/TestClock";
import { assert } from "vitest";

import access from "../../src/index.ts";
import { bindings, open } from "../till.ts";

const setup = Effect.gen(function* () {
  const site = yield* open;
  const customerId = yield* site.customer("listener");
  const purchase: Purchase = {
    checkoutId: "audio-1",
    customerId,
    resources: ["harbour-loop"],
  };
  return { ...site, purchase };
});

it.effect("returns only resources owned by this account, including on a large library page", () =>
  Effect.gen(function* () {
    const { read, purchases, customer, purchase } = yield* setup;
    yield* purchases.fulfil(purchase);
    yield* purchases.fulfil({ ...purchase, checkoutId: "audio-2", resources: ["hills"] });
    yield* purchases.fulfil({
      checkoutId: "audio-3",
      customerId: yield* customer("other"),
      resources: ["headland"],
    });

    const page = Array.from({ length: 120 }, (_, index) => `walk-${index}`);
    page.push("harbour-loop", "headland", "harbour-loop");
    expect(yield* read.hasMany("listener", page)).toEqual(new Set(["harbour-loop"]));
    expect(yield* read.hasMany("listener", [])).toEqual(new Set());
    expect(yield* read.resources("listener")).toEqual(new Set(["harbour-loop", "hills"]));
    expect(yield* read.has("other", "harbour-loop")).toBe(false);
    expect(yield* read.resources("visitor")).toEqual(new Set());
    expect(yield* read.resources(null)).toEqual(new Set());
  }),
);

it.effect("closing one pass leaves the others open, whatever condition the seller adds", () =>
  Effect.gen(function* () {
    const { read, passes, customer } = yield* setup;
    const customerId = yield* customer("listener");
    const pass = {
      checkoutId: "pass-1",
      agreementId: "pass-1",
      customerId,
      happened: true,
    };
    yield* passes.open(pass);
    yield* passes.close({ ...pass, checkoutId: "pass-2", agreementId: "pass-2" });
    expect(yield* read.has("listener", "harbour-loop")).toBe(true);
    yield* passes.close(pass);
    expect(yield* read.has("listener", "harbour-loop")).toBe(false);
  }),
);

it.effect("a pass opens and closes only if the seller's own change happened", () =>
  Effect.gen(function* () {
    const { read, passes, customer } = yield* setup;
    const customerId = yield* customer("listener");
    const pass = { checkoutId: "pass-1", agreementId: "pass-1", customerId };
    const listens = read.has("listener", "harbour-loop");
    yield* passes.open({ ...pass, happened: false });
    expect(yield* listens).toBe(false);
    yield* passes.open({ ...pass, happened: true });
    yield* passes.close({ ...pass, happened: false });
    expect(yield* listens).toBe(true);
    yield* passes.close({ ...pass, happened: true });
    expect(yield* listens).toBe(false);
  }),
);

it.effect("refunding one checkout preserves a second purchase of the same recording", () =>
  Effect.gen(function* () {
    const { read, purchases, purchase } = yield* setup;
    const second = { ...purchase, checkoutId: "audio-2" };
    yield* purchases.fulfil(purchase);
    yield* purchases.fulfil(second);
    yield* purchases.refund(purchase);
    yield* purchases.refund(purchase);
    expect(yield* read.has("listener", "harbour-loop")).toBe(true);

    yield* purchases.refund(second);
    expect(yield* read.has("listener", "harbour-loop")).toBe(false);
  }),
);

it.effect("an early refund survives restart and repeated payment confirmations", () =>
  Effect.gen(function* () {
    const { purchases, purchase } = yield* setup;
    yield* purchases.refund(purchase);
    const restarted = yield* open;
    yield* restarted.purchases.fulfil(purchase);
    yield* restarted.purchases.fulfil(purchase);
    expect(yield* restarted.read.resources("listener")).toEqual(new Set());
  }),
);

it.effect("a refund wins even when a paid replay runs concurrently", () =>
  Effect.gen(function* () {
    const { read, purchases, purchase } = yield* setup;
    yield* purchases.fulfil(purchase);
    yield* Effect.all([purchases.refund(purchase), purchases.fulfil(purchase)], { concurrency: 2 });
    expect(yield* read.has("listener", "harbour-loop")).toBe(false);
  }),
);

it.effect("a reused checkout cannot transfer a purchase or refund a different resource", () =>
  Effect.gen(function* () {
    const { read, purchases, customer, purchase } = yield* setup;
    const other = yield* customer("other");
    yield* purchases.fulfil(purchase);
    const transfer = yield* Effect.result(purchases.fulfil({ ...purchase, customerId: other }));
    const refund = yield* Effect.result(purchases.refund({ ...purchase, resources: ["hills"] }));
    expect(Result.isFailure(transfer)).toBe(true);
    expect(Result.isFailure(refund)).toBe(true);
    expect(yield* read.resources("listener")).toEqual(new Set(["harbour-loop"]));
    expect(yield* read.resources("other")).toEqual(new Set());
  }),
);

it.effect("a checkout grants and refunds its complete resource set regardless of line order", () =>
  Effect.gen(function* () {
    const { read, purchases, purchase } = yield* setup;
    const { checkoutId, customerId } = purchase;
    const bundle = {
      checkoutId,
      customerId,
      resources: ["harbour-loop", "beach", "beach"],
    } as const;
    yield* purchases.fulfil(bundle);
    expect(yield* read.resources("listener")).toEqual(new Set(["harbour-loop", "beach"]));
    const reordered = { checkoutId, customerId, resources: ["beach", "harbour-loop"] } as const;
    yield* purchases.refund(reordered);
    yield* purchases.fulfil(bundle);
    expect(yield* read.resources("listener")).toEqual(new Set());
  }),
);

it.effect("a conflicting replay cannot add, remove or transfer a single item of a bundle", () =>
  Effect.gen(function* () {
    const { read, purchases, customer, purchase } = yield* setup;
    const { checkoutId, customerId } = purchase;
    const bundle = { checkoutId, customerId, resources: ["harbour-loop", "beach"] } as const;
    yield* purchases.fulfil(bundle);
    const other = yield* customer("another");
    expect(yield* Effect.isFailure(purchases.refund(purchase))).toBe(true);
    expect(yield* Effect.isFailure(purchases.fulfil({ ...bundle, customerId: other }))).toBe(true);
    expect(
      yield* Effect.isFailure(purchases.fulfil({ ...bundle, resources: ["beach", "hills"] })),
    ).toBe(true);
    expect(yield* read.resources("listener")).toEqual(new Set(["harbour-loop", "beach"]));
    expect(yield* read.resources("another")).toEqual(new Set());
  }),
);

it.effect("a support reference records what the listener could open, for one day", () =>
  Effect.gen(function* () {
    const now = 1_735_689_600_000;
    yield* TestClock.setTime(now);
    const { purchases, purchase, report, runSchedule } = yield* setup;
    const { checkoutId, resource } = { checkoutId: crypto.randomUUID(), resource: "harbour-loop" };
    const denied = yield* report("listener", { resource, checkoutId: checkoutId.toUpperCase() });
    yield* purchases.fulfil(purchase);
    const granted = yield* report("listener", { resource });
    assert(denied.status === "reported" && granted.status === "reported");
    expect(denied.reference).toMatch(/^pk_[a-f0-9]{16}$/u);
    expect(denied.expiresAt).toBe(now + 24 * 60 * 60 * 1000);
    const saved = Effect.promise(async () => {
      const { results } = await env.DB.prepare(
        "SELECT reference, user_id, resource, checkout_id, granted FROM access_reports ORDER BY granted",
      ).all();
      return results;
    });
    const row = { user_id: "listener", resource };
    expect(yield* saved).toEqual([
      { ...row, reference: denied.reference, checkout_id: checkoutId, granted: 0 },
      { ...row, reference: granted.reference, checkout_id: null, granted: 1 },
    ]);

    yield* TestClock.setTime(denied.expiresAt - 1);
    yield* runSchedule("access", "delete-expired-reports");
    expect(yield* saved).toHaveLength(2);
    yield* TestClock.setTime(denied.expiresAt);
    yield* runSchedule("access", "delete-expired-reports");
    expect(yield* saved).toEqual([]);
  }),
);

it.effect("a report needs a signed-in visitor and a real name for what they tried to open", () =>
  Effect.gen(function* () {
    const { report } = yield* setup;
    const resource = "harbour-loop";
    expect(yield* report(null, { resource })).toEqual({ status: "forbidden" });
    for (const input of [
      { resource: "" },
      { resource: "x".repeat(257) },
      { resource, checkoutId: "latest" },
      { resource, granted: true },
    ])
      expect(yield* report("listener", input)).toEqual({ status: "invalid" });
  }),
);

it.effect.each([
  { others: [customers], message: "access needs Users. Add the auth module" },
  { others: [auth], message: "access needs Customers. Add the customers module" },
])("a release stops with the fix: $message", ({ others, message }) =>
  Effect.gen(function* () {
    const refused = yield* Effect.flip(openModules(bindings, { modules: [access, ...others] }));
    expect(refused.message).toContain(message);
  }),
);
