import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as TestClock from "effect/testing/TestClock";

import { open } from "../box-office.ts";

const january = 1_735_689_600_000;
const february = 1_738_368_000_000;
const march = 1_740_787_200_000;

const januaryPass = {
  checkoutId: "pass-1",
  checkoutOpenedAt: january - 1,
  plan: "library",
  resources: ["harbour-loop", "headland"],
  startsAt: january,
  endsAt: february,
};

const setup = Effect.gen(function* () {
  const services = yield* open;
  const customerId = yield* services.customer("listener");
  const pass = { ...januaryPass, customerId };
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

it.effect("the whole library opens at the first millisecond and closes at the end", () =>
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
    expect(yield* read.hasMany("listener", ["harbour-loop", "headland", "hills"])).toEqual(
      new Set(["harbour-loop", "headland"]),
    );

    yield* TestClock.setTime(february - 1);
    expect(yield* read.has("listener", "headland")).toBe(true);
    yield* TestClock.setTime(february);
    const restarted = yield* open;
    expect(yield* restarted.subscriptions.get("pass-1")).toMatchObject({
      status: "expired",
      renews: false,
      paidThrough: null,
    });
    expect(yield* restarted.read.resources("listener")).toEqual(new Set());
  }),
);

it.effect("a renewal arriving before the first period never hides current access", () =>
  Effect.gen(function* () {
    const { subscriptions, pass, renewal } = yield* setup;
    yield* TestClock.setTime(january);
    yield* subscriptions.fulfil(renewal);
    yield* subscriptions.fulfil(pass);
    expect(yield* subscriptions.get("pass-1")).toMatchObject({
      status: "active",
      endsAt: february,
      paidThrough: march,
    });

    yield* TestClock.setTime(february);
    const restarted = yield* open;
    yield* restarted.subscriptions.fulfil(pass);
    expect(yield* restarted.subscriptions.list("listener")).toMatchObject([
      { agreementId: "pass-1", status: "active", startsAt: february, endsAt: march },
    ]);
    expect(yield* restarted.read.has("listener", "headland")).toBe(true);
  }),
);

it.effect("stopping renewals leaves the paid period intact and prevents a later extension", () =>
  Effect.gen(function* () {
    const { subscriptions, pass, renewal } = yield* setup;
    yield* TestClock.setTime(january);
    yield* subscriptions.fulfil(pass);
    expect(yield* subscriptions.cancelAtPeriodEnd("pass-1")).toBe(true);
    const restarted = yield* open;
    expect(yield* restarted.subscriptions.get("pass-1")).toMatchObject({
      status: "active",
      renews: false,
    });
    expect(yield* restarted.read.has("listener", "headland")).toBe(true);
    yield* TestClock.setTime(february);
    expect(yield* Effect.isFailure(restarted.subscriptions.fulfil(renewal))).toBe(true);
    expect(yield* restarted.subscriptions.get("pass-1")).toMatchObject({ status: "expired" });
    expect(yield* restarted.read.has("listener", "headland")).toBe(false);
  }),
);

it.effect("refunding one pass leaves another on the same plan active", () =>
  Effect.gen(function* () {
    const { subscriptions, read, pass } = yield* setup;
    yield* TestClock.setTime(january);
    yield* subscriptions.fulfil(pass);
    yield* subscriptions.fulfil({ ...pass, checkoutId: "pass-2" });
    yield* subscriptions.refund(pass);
    expect(yield* subscriptions.list("listener")).toMatchObject([
      { agreementId: "pass-1", status: "refunded", renews: false },
      { agreementId: "pass-2", status: "active" },
    ]);
    expect(yield* read.has("listener", "headland")).toBe(true);
  }),
);

it.effect("a refund arriving before the paid event cannot be undone by a replay", () =>
  Effect.gen(function* () {
    const { subscriptions, pass } = yield* setup;
    yield* TestClock.setTime(january);
    yield* subscriptions.refund(pass);
    const restarted = yield* open;
    yield* restarted.subscriptions.refund(pass);
    yield* restarted.subscriptions.fulfil(pass);
    expect(yield* restarted.subscriptions.get("pass-1")).toMatchObject({
      status: "refunded",
      renews: false,
    });
    expect(yield* restarted.read.resources("listener")).toEqual(new Set());
  }),
);

it.effect("a refunded purchase stays playable only until the independent pass expires", () =>
  Effect.gen(function* () {
    const { subscriptions, purchases, read, pass } = yield* setup;
    yield* TestClock.setTime(january);
    const audio = {
      checkoutId: "audio-1",
      customerId: pass.customerId,
      resources: ["harbour-loop"],
    } as const;
    yield* purchases.fulfil(audio);
    yield* subscriptions.fulfil(pass);
    yield* purchases.refund(audio);
    yield* purchases.fulfil(audio);
    expect(yield* read.has("listener", "harbour-loop")).toBe(true);
    yield* TestClock.setTime(february);
    expect(yield* read.has("listener", "harbour-loop")).toBe(false);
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
    yield* Effect.all([subscriptions.refund(renewal), subscriptions.fulfil(renewal)], {
      concurrency: 2,
    });
    expect(yield* read.has("listener", "headland")).toBe(true);
    yield* TestClock.setTime(february);
    expect(yield* subscriptions.get("pass-1")).toMatchObject({ status: "refunded" });
    expect(yield* read.resources("listener")).toEqual(new Set(["harbour-loop"]));
  }),
);

it.effect("changing a plan cannot change a paid period on replay", () =>
  Effect.gen(function* () {
    const { subscriptions, pass } = yield* setup;
    yield* TestClock.setTime(january);
    yield* subscriptions.fulfil(pass);
    const { read } = yield* open;
    yield* subscriptions.fulfil({ ...pass, resources: ["hills"] });
    expect(yield* read.resources("listener")).toEqual(new Set(["harbour-loop", "headland"]));

    yield* subscriptions.refund(pass);
    yield* subscriptions.fulfil(pass);
    expect(yield* read.resources("listener")).toEqual(new Set());
    expect(yield* subscriptions.get("pass-1")).toMatchObject({ status: "refunded" });
  }),
);

it.effect("a period cannot move to another agreement, customer or billing window", () =>
  Effect.gen(function* () {
    const { subscriptions, customer, pass, renewal, read } = yield* setup;
    yield* TestClock.setTime(january);
    const other = yield* customer("other");
    yield* subscriptions.fulfil(pass);

    const transfer = { ...pass, agreementId: "different" };
    expect(yield* Effect.isFailure(subscriptions.fulfil(transfer))).toBe(true);
    expect(yield* subscriptions.get("different")).toBeNull();
    expect(yield* Effect.isFailure(subscriptions.fulfil({ ...renewal, customerId: other }))).toBe(
      true,
    );
    expect(yield* Effect.isFailure(subscriptions.refund({ ...pass, endsAt: march }))).toBe(true);
    expect(yield* read.has("listener", "headland")).toBe(true);
    yield* TestClock.setTime(february);
    expect(yield* read.resources("other")).toEqual(new Set());
    expect(yield* read.resources("listener")).toEqual(new Set());
  }),
);

it.effect("renewals follow the last prepaid period of an eligible agreement", () =>
  Effect.gen(function* () {
    const { subscriptions, pass, renewal } = yield* setup;
    yield* TestClock.setTime(january);
    yield* subscriptions.fulfil(pass);
    yield* subscriptions.fulfil(renewal);
    expect(yield* subscriptions.renewalStart(renewal)).toBe(march);
    expect(yield* subscriptions.renewalStart({ ...renewal, customerId: "other" })).toBeNull();
    expect(yield* subscriptions.renewalStart({ ...renewal, plan: "other" })).toBeNull();
    yield* subscriptions.refund(renewal);
    expect(yield* subscriptions.renewalStart(renewal)).toBe(february);
    yield* subscriptions.cancelAtPeriodEnd(pass.checkoutId);
    expect(yield* subscriptions.get(pass.checkoutId)).toMatchObject({
      paidThrough: february,
      renews: false,
    });
    expect(yield* subscriptions.renewalStart(renewal)).toBeNull();
  }),
);

it.effect("invalid timestamps cannot consume a checkout", () =>
  Effect.gen(function* () {
    const { subscriptions, pass, read } = yield* setup;
    yield* TestClock.setTime(january);
    for (const invalid of [
      { ...pass, endsAt: january },
      { ...pass, startsAt: january + 0.5 },
      { ...pass, endsAt: Number.MAX_SAFE_INTEGER + 1 },
    ]) {
      expect(yield* Effect.isFailure(subscriptions.fulfil(invalid))).toBe(true);
    }
    expect(yield* subscriptions.get("pass-1")).toBeNull();
    yield* subscriptions.fulfil(pass);
    expect(yield* read.has("listener", "harbour-loop")).toBe(true);
  }),
);

it.effect("a failed grant rolls back the period so another Worker can fulfil it", () =>
  Effect.gen(function* () {
    const { customer, subscriptions } = yield* open;
    const tables = env.DB.prepare("ALTER TABLE access_memberships RENAME TO away");
    yield* Effect.promise(() => tables.run());
    yield* TestClock.setTime(january);
    const period = { ...januaryPass, customerId: yield* customer("listener") };
    expect(Exit.isFailure(yield* Effect.exit(subscriptions.fulfil(period)))).toBe(true);
    expect(yield* subscriptions.get("pass-1")).toBeNull();

    const repaired = env.DB.prepare("ALTER TABLE away RENAME TO access_memberships");
    yield* Effect.promise(() => repaired.run());
    const restarted = yield* open;
    yield* restarted.subscriptions.fulfil(period);
    expect(yield* restarted.subscriptions.get("pass-1")).toMatchObject({ status: "active" });
    expect(yield* restarted.read.resources("listener")).toEqual(
      new Set(["harbour-loop", "headland"]),
    );
  }),
);

it.effect("one period can be paid once, until the first payment for it is refunded", () =>
  Effect.gen(function* () {
    const { subscriptions, pass, renewal } = yield* setup;
    const again = { ...renewal, checkoutId: "renewal-2" };
    yield* subscriptions.fulfil(pass);
    yield* subscriptions.fulfil(renewal);
    expect(Exit.isFailure(yield* Effect.exit(subscriptions.fulfil(again)))).toBe(true);
    yield* subscriptions.fulfil(renewal);
    yield* subscriptions.refund(renewal);
    yield* subscriptions.fulfil(again);
    expect(yield* subscriptions.get("pass-1")).toMatchObject({ paidThrough: march });
  }),
);

it.effect("only the visitor who holds a pass can stop its renewals", () =>
  Effect.gen(function* () {
    const { subscriptions, customer, pass } = yield* setup;
    yield* customer("other");
    yield* TestClock.setTime(january);
    yield* subscriptions.fulfil(pass);
    for (const someone of ["other", "visitor", null])
      expect(yield* subscriptions.cancelAtPeriodEnd("pass-1", someone)).toBe(false);
    expect(yield* subscriptions.cancelAtPeriodEnd("missing")).toBe(false);
    expect(yield* subscriptions.get("pass-1")).toMatchObject({ renews: true });
    expect(yield* subscriptions.list("other")).toEqual([]);

    expect(yield* subscriptions.cancelAtPeriodEnd("pass-1")).toBe(true);
    expect(yield* subscriptions.get("pass-1")).toMatchObject({ renews: false });
  }),
);

it.effect("stopping renewals again never admits a checkout opened after the first time", () =>
  Effect.gen(function* () {
    const { subscriptions, pass, renewal } = yield* setup;
    yield* TestClock.setTime(january);
    yield* subscriptions.fulfil(pass);
    yield* subscriptions.cancelAtPeriodEnd("pass-1");
    yield* TestClock.setTime(february - 1);
    yield* subscriptions.cancelAtPeriodEnd("pass-1");
    const late = { ...renewal, checkoutOpenedAt: january + 1 };
    expect(yield* Effect.isFailure(subscriptions.fulfil(late))).toBe(true);
    yield* subscriptions.fulfil({ ...renewal, checkoutOpenedAt: january });
    expect(yield* subscriptions.get("pass-1")).toMatchObject({ paidThrough: march });
  }),
);
