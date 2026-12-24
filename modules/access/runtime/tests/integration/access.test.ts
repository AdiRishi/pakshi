import { expect, it } from "@effect/vitest";
import type { Purchase } from "@pakshi/access-service";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { assert } from "vitest";

import { open } from "../till.ts";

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
    expect(yield* read.resources("listener")).toEqual(new Set(["harbour-loop", "hills"]));
    expect(yield* read.has("other", "harbour-loop")).toBe(false);
    expect(yield* read.resources(null)).toEqual(new Set());
  }),
);

it.effect(
  "a pass opens and closes with the seller's own change, and leaves other passes alone",
  () =>
    Effect.gen(function* () {
      const { read, passes, customer } = yield* setup;
      const customerId = yield* customer("listener");
      const pass = { checkoutId: "pass-1", agreementId: "pass-1", customerId };
      const listens = read.has("listener", "harbour-loop");
      yield* passes.open({ ...pass, happened: false });
      expect(yield* listens).toBe(false);
      yield* passes.open({ ...pass, happened: true });
      yield* passes.close({ ...pass, happened: false });
      const other = { ...pass, checkoutId: "pass-2", agreementId: "pass-2" };
      yield* passes.close({ ...other, happened: true });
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

it.effect("a refund arriving before the paid event cannot be undone by it", () =>
  Effect.gen(function* () {
    const { purchases, purchase, read } = yield* setup;
    yield* purchases.refund(purchase);
    yield* purchases.fulfil(purchase);
    expect(yield* read.resources("listener")).toEqual(new Set());
  }),
);

it.effect("a bundle is granted and refunded whole, to the customer who bought it", () =>
  Effect.gen(function* () {
    const { read, purchases, customer, purchase } = yield* setup;
    const { checkoutId, customerId } = purchase;
    const bundle = { checkoutId, customerId, resources: ["harbour-loop", "beach"] } as const;
    yield* purchases.fulfil(bundle);
    const other = yield* customer("other");
    expect(yield* Effect.isFailure(purchases.refund(purchase))).toBe(true);
    for (const change of [{ customerId: other }, { resources: ["beach", "hills"] }] as const)
      expect(yield* Effect.isFailure(purchases.fulfil({ ...bundle, ...change }))).toBe(true);
    expect(yield* read.resources("listener")).toEqual(new Set(["harbour-loop", "beach"]));
    expect(yield* read.resources("other")).toEqual(new Set());
    yield* purchases.refund({ ...bundle, resources: ["beach", "harbour-loop"] });
    expect(yield* read.resources("listener")).toEqual(new Set());
  }),
);

it.effect("a support reference records what the listener could open, for one day", () =>
  Effect.gen(function* () {
    const now = 1_735_689_600_000;
    yield* TestClock.setTime(now);
    const { purchases, purchase, report, runSchedule } = yield* setup;
    const { checkoutId, resource } = { checkoutId: crypto.randomUUID(), resource: "harbour-loop" };
    expect(yield* report(null, { resource })).toEqual({ status: "forbidden" });
    const denied = yield* report("listener", { resource, checkoutId });
    yield* purchases.fulfil(purchase);
    const granted = yield* report("listener", { resource });
    assert(denied.status === "reported" && granted.status === "reported");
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
