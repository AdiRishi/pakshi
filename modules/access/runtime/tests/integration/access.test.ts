import { expect, it } from "@effect/vitest";
import type { Purchase } from "@pakshi/access-service";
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

it.effect("staff see why someone can open something, and give or end it", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.UTC(2027, 0, 1));
    const { read, purchases, purchase, customer, staff } = yield* setup;
    yield* customer("other");
    yield* purchases.fulfil(purchase);
    const until = "2027-02-01T00:00:00.000Z";
    const gift = { person: "listener", what: ["harbour-loop"], until, note: "Broken player" };
    // The reply got lost, so staff pressed again.
    for (const _ of [1, 2]) expect(yield* staff.give("gift-1", gift)).toEqual({ status: "done" });
    const rows = yield* staff.people("listener@");
    const row = (reason: string) => rows.find(({ why }) => why === reason);
    expect(rows).toHaveLength(2);
    expect(row("bought")).toMatchObject({
      person: "listener@walks.example",
      what: ["harbour-loop"],
      state: "open",
    });
    expect(row("given")).toMatchObject({
      state: "open",
      until,
      givenBy: "priya",
      note: "Broken player",
    });
    expect(yield* staff.people("other")).toEqual([]);

    expect(yield* staff.end(row("bought")?.id ?? "")).toEqual({ status: "done" });
    // The payment is reported again, which must not open what staff ended.
    yield* purchases.fulfil(purchase);
    expect(yield* read.has("listener", "harbour-loop")).toBe(true);
    yield* TestClock.setTime(Date.parse(until));
    expect(yield* read.has("listener", "harbour-loop")).toBe(false);
    const ended = (yield* staff.people("listener")).find(({ why }) => why === "bought");
    expect(ended).toMatchObject({ state: "ended", endedBy: "priya" });
  }),
);

it.effect("staff can give a whole library at once", () =>
  Effect.gen(function* () {
    const { read, purchases, purchase, staff } = yield* setup;
    const first = "walk-0";
    const others = Array.from({ length: 119 }, (_, index) => `walk-${index + 1}`);
    yield* purchases.fulfil({ ...purchase, resources: [first, ...others] });
    const gift = { person: "newcomer", what: [first, ...others] };
    expect(yield* staff.give("gift-1", gift)).toEqual({ status: "done" });
    expect((yield* read.resources("newcomer")).size).toBe(120);
  }),
);

it.effect(
  "a pass was over when its last period ran out, whatever was refunded before or since",
  () =>
    Effect.gen(function* () {
      const day = (month: number, date: number) => Date.UTC(2027, month, date);
      yield* TestClock.setTime(day(0, 1));
      const { passes, customer, staff } = yield* setup;
      const customerId = yield* customer("listener");
      const january = { checkoutId: "january", startsAt: day(0, 1), endsAt: day(1, 1) };
      const february = { checkoutId: "february", startsAt: day(1, 1), endsAt: day(2, 1) };
      const [first, second] = [january, february].map((period) => ({
        ...period,
        agreementId: "january",
        customerId,
        happened: true,
      }));
      assert(first && second);
      yield* passes.open(first);
      yield* passes.open(second);
      yield* passes.close(second, day(0, 10));
      yield* TestClock.setTime(day(2, 5));
      const until = "2027-02-01T00:00:00.000Z";
      expect(yield* staff.people("listener")).toMatchObject([{ state: "ended", until }]);
      yield* passes.close(first, day(2, 5));
      expect(yield* staff.people("listener")).toMatchObject([{ state: "ended", until }]);
    }),
);

it.effect("staff can only give what is on sale or what somebody already has", () =>
  Effect.gen(function* () {
    const { purchases, purchase, staff } = yield* setup;
    yield* purchases.fulfil({ ...purchase, resources: ["old-walk"] });
    expect(yield* staff.choices("")).toEqual([
      { id: "harbour-loop", title: "Harbour Loop" },
      { id: "old-walk", title: "old-walk" },
    ]);
    expect(
      yield* staff.give("gift-1", { person: "listener", what: ["harbour-lop"] }),
    ).toMatchObject({ status: "invalid" });
  }),
);

it.effect("staff see what a visitor reported for 30 days, or until they have dealt with it", () =>
  Effect.gen(function* () {
    const now = 1_735_689_600_000;
    yield* TestClock.setTime(now);
    const { purchases, purchase, customer, report, runSchedule, staff } = yield* setup;
    const checkoutId = crypto.randomUUID();
    const problem = { resource: "harbour-loop", checkoutId };
    expect(yield* report(null, problem)).toEqual({ status: "forbidden" });
    const denied = yield* report("listener", problem);
    assert(denied.status === "reported");
    // A repeat without the purchase keeps the one that they named.
    expect(yield* report("listener", { resource: "harbour-loop" })).toEqual(denied);
    expect(yield* report("listener", { resource: "nonsense" })).toEqual({ status: "invalid" });
    // They bought it with another account, and then got it on this one too.
    yield* purchases.fulfil({ ...purchase, checkoutId, customerId: yield* customer("other") });
    yield* purchases.fulfil(purchase);
    expect(yield* staff.reports()).toMatchObject([
      {
        id: denied.reference,
        person: "listener@walks.example",
        what: "harbour-loop",
        couldOpen: false,
        canOpen: true,
        recipient: "other@walks.example",
        checkoutId,
      },
    ]);
    // Staff paste what the visitor sent, or type a part of it.
    expect(yield* staff.findReports(` ${denied.reference.toUpperCase()} `)).toHaveLength(1);
    expect(yield* staff.findReports("pk_unknown")).toEqual([]);
    yield* TestClock.setTime(now + 30 * 24 * 60 * 60 * 1000 - 1);
    yield* runSchedule("access", "delete-expired-reports");
    expect(yield* staff.reports()).toHaveLength(1);
    yield* TestClock.setTime(denied.expiresAt);
    yield* runSchedule("access", "delete-expired-reports");
    expect(yield* staff.reports()).toEqual([]);

    const again = yield* report("listener", problem);
    assert(again.status === "reported");
    yield* staff.dismiss(again.reference);
    expect(yield* staff.reports()).toEqual([]);
  }),
);
