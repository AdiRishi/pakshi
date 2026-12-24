import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { open } from "../box-office.ts";

const january = 1_735_689_600_000;
const february = 1_738_368_000_000;
const march = 1_740_787_200_000;

const setup = Effect.gen(function* () {
  const services = yield* open;
  const customerId = yield* services.customer("listener");
  const pass = {
    customerId,
    checkoutId: "pass-1",
    checkoutOpenedAt: january - 1,
    plan: "library",
    resources: ["harbour-loop", "headland"],
    startsAt: january,
    endsAt: february,
  };
  const renewal = {
    ...pass,
    agreementId: "pass-1",
    checkoutId: "renewal-1",
    checkoutOpenedAt: february,
    startsAt: february,
    endsAt: march,
  };
  return { ...services, pass, renewal };
});

it.effect("a pass opens its library for its holder at the start, and closes it at the end", () =>
  Effect.gen(function* () {
    const { subscriptions, read, pass } = yield* setup;
    yield* TestClock.setTime(january - 1);
    yield* subscriptions.fulfil(pass);
    expect(yield* subscriptions.get("pass-1")).toMatchObject({ status: "scheduled" });
    expect(yield* read.resources("listener")).toEqual(new Set());

    yield* TestClock.setTime(january);
    expect(yield* subscriptions.list("listener")).toEqual([
      {
        agreementId: "pass-1",
        plan: "library",
        status: "active",
        renews: true,
        startsAt: january,
        endsAt: february,
        paidThrough: february,
      },
    ]);
    expect(yield* subscriptions.list("visitor")).toEqual([]);
    expect(yield* read.resources("listener")).toEqual(new Set(["harbour-loop", "headland"]));

    yield* TestClock.setTime(february);
    expect(yield* subscriptions.get("pass-1")).toMatchObject({ status: "expired", renews: false });
    expect(yield* read.resources("listener")).toEqual(new Set());
  }),
);

it.effect("a renewal extends the pass, also if its payment arrives first", () =>
  Effect.gen(function* () {
    const { subscriptions, read, pass, renewal } = yield* setup;
    yield* TestClock.setTime(january);
    yield* subscriptions.fulfil(renewal);
    yield* subscriptions.fulfil(pass);
    expect(yield* subscriptions.get("pass-1")).toMatchObject({
      status: "active",
      endsAt: february,
      paidThrough: march,
    });
    yield* TestClock.setTime(february);
    expect(yield* subscriptions.list("listener")).toMatchObject([
      { agreementId: "pass-1", status: "active", startsAt: february, endsAt: march },
    ]);
    expect(yield* read.has("listener", "headland")).toBe(true);
  }),
);

it.effect("only its holder can stop a pass from renewing, and the paid period stays", () =>
  Effect.gen(function* () {
    const { subscriptions, customer, read, pass, renewal } = yield* setup;
    yield* customer("other");
    yield* TestClock.setTime(january);
    yield* subscriptions.fulfil(pass);
    for (const someone of ["other", null])
      expect(yield* subscriptions.cancelAtPeriodEnd("pass-1", someone)).toBe(false);
    expect(yield* subscriptions.get("pass-1")).toMatchObject({ renews: true });

    expect(yield* subscriptions.cancelAtPeriodEnd("pass-1")).toBe(true);
    expect(yield* subscriptions.get("pass-1")).toMatchObject({ status: "active", renews: false });
    expect(yield* read.has("listener", "headland")).toBe(true);
    expect(yield* subscriptions.renewalStart(renewal)).toBeNull();
    expect(yield* Effect.isFailure(subscriptions.fulfil(renewal))).toBe(true);
    // They had opened this checkout before they stopped the renewals.
    yield* subscriptions.fulfil({ ...renewal, checkoutOpenedAt: january });
    expect(yield* subscriptions.get("pass-1")).toMatchObject({ paidThrough: march });
  }),
);

it.effect("a refund arriving before the paid event cannot be undone by it", () =>
  Effect.gen(function* () {
    const { subscriptions, read, pass } = yield* setup;
    yield* TestClock.setTime(january);
    yield* subscriptions.refund(pass);
    yield* subscriptions.fulfil(pass);
    expect(yield* subscriptions.get("pass-1")).toMatchObject({ status: "ended", renews: false });
    expect(yield* read.resources("listener")).toEqual(new Set());
  }),
);

it.effect("refunding a renewal preserves the current period and a separate purchase", () =>
  Effect.gen(function* () {
    const { subscriptions, purchases, read, pass, renewal } = yield* setup;
    yield* TestClock.setTime(january);
    yield* purchases.fulfil({
      checkoutId: "audio-1",
      customerId: pass.customerId,
      resources: ["harbour-loop"],
    });
    yield* subscriptions.fulfil(pass);
    yield* subscriptions.fulfil(renewal);
    yield* subscriptions.refund(renewal);
    expect(yield* read.has("listener", "headland")).toBe(true);
    yield* TestClock.setTime(february);
    expect(yield* subscriptions.get("pass-1")).toMatchObject({ status: "ended" });
    expect(yield* read.resources("listener")).toEqual(new Set(["harbour-loop"]));
  }),
);

it.effect("a period cannot move to another agreement, customer or billing window", () =>
  Effect.gen(function* () {
    const { subscriptions, customer, pass, renewal, read } = yield* setup;
    yield* TestClock.setTime(january);
    const other = yield* customer("other");
    yield* subscriptions.fulfil(pass);

    for (const change of [
      { ...pass, agreementId: "different" },
      { ...pass, endsAt: march },
      { ...renewal, customerId: other },
    ])
      expect(yield* Effect.isFailure(subscriptions.fulfil(change))).toBe(true);
    expect(yield* read.has("listener", "headland")).toBe(true);
    yield* TestClock.setTime(february);
    expect(yield* read.resources("other")).toEqual(new Set());
    expect(yield* read.resources("listener")).toEqual(new Set());
  }),
);

it.effect("the next renewal starts where the paid time ends, and each period sells once", () =>
  Effect.gen(function* () {
    const { subscriptions, pass, renewal } = yield* setup;
    yield* TestClock.setTime(january);
    yield* subscriptions.fulfil(pass);
    yield* subscriptions.fulfil(renewal);
    expect(yield* subscriptions.renewalStart(renewal)).toBe(march);
    expect(yield* subscriptions.renewalStart({ ...renewal, customerId: "other" })).toBeNull();
    const again = { ...renewal, checkoutId: "renewal-2" };
    expect(yield* Effect.isFailure(subscriptions.fulfil(again))).toBe(true);
    yield* subscriptions.refund(renewal);
    expect(yield* subscriptions.renewalStart(renewal)).toBe(february);
    yield* subscriptions.fulfil(again);
    expect(yield* subscriptions.get("pass-1")).toMatchObject({ paidThrough: march });
  }),
);

it.effect("a pass that staff give adds its time to the one that the listener paid for", () =>
  Effect.gen(function* () {
    const { subscriptions, staff, read, pass } = yield* setup;
    yield* TestClock.setTime(january);
    yield* subscriptions.fulfil(pass);
    const until = new Date(march).toISOString();
    const gift = { person: "listener", plan: "library", until, note: "The app was down" };
    // The reply got lost, so staff pressed again.
    for (const _ of [1, 2]) expect(yield* staff.give("gift-1", gift)).toEqual({ status: "done" });
    expect(yield* subscriptions.list("listener")).toMatchObject([
      { agreementId: "pass-1", status: "active", endsAt: february, paidThrough: march },
    ]);
    expect(yield* staff.passes("listener")).toMatchObject([
      { id: "pass-1", state: "active", until, givenBy: "priya", note: "The app was down" },
    ]);
    yield* TestClock.setTime(february);
    expect(yield* read.has("listener", "headland")).toBe(true);
    yield* TestClock.setTime(march);
    expect(yield* read.has("listener", "headland")).toBe(false);
  }),
);

it.effect("a buyer gets the month they paid for, although staff gave part of it meanwhile", () =>
  Effect.gen(function* () {
    const { subscriptions, staff, read, pass, renewal } = yield* setup;
    yield* TestClock.setTime(january);
    yield* subscriptions.fulfil(pass);
    const until = "2025-02-08T00:00:00.000Z";
    const gift = { person: "listener", plan: "library", until };
    expect(yield* staff.give("gift-1", gift)).toEqual({ status: "done" });
    // They had opened this checkout before.
    yield* subscriptions.fulfil({ ...renewal, checkoutOpenedAt: january - 1 });
    expect(yield* subscriptions.get("pass-1")).toMatchObject({ paidThrough: march });
    yield* TestClock.setTime(march - 1);
    expect(yield* read.has("listener", "headland")).toBe(true);
  }),
);

it.effect("a pass that staff end closes everything it opens, and nobody can renew it", () =>
  Effect.gen(function* () {
    const { subscriptions, purchases, staff, read, pass, renewal } = yield* setup;
    yield* TestClock.setTime(january);
    const { customerId } = pass;
    yield* purchases.fulfil({ checkoutId: "audio-1", customerId, resources: ["harbour-loop"] });
    yield* subscriptions.fulfil(pass);
    yield* subscriptions.fulfil(renewal);
    const early = "2025-01-10T00:00:00.000Z";
    yield* TestClock.setTime(Date.parse(early));
    expect(yield* staff.end("pass-1")).toEqual({ status: "done" });
    // Both payments are reported again, which must not open what staff ended.
    yield* subscriptions.fulfil(pass);
    yield* subscriptions.fulfil(renewal);
    expect(yield* read.resources("listener")).toEqual(new Set(["harbour-loop"]));
    expect(yield* subscriptions.get("pass-1")).toMatchObject({ status: "ended", renews: false });
    expect(yield* subscriptions.renewalStart(renewal)).toBeNull();
    expect(yield* staff.passes("listener")).toMatchObject([
      { state: "ended", until: early, endedBy: "priya" },
    ]);
  }),
);
