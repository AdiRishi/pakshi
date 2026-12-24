import { expect, it } from "@effect/vitest";
import access from "@pakshi/access-runtime";
import { Memberships, Purchases } from "@pakshi/access-service";
import { Customers } from "@pakshi/customer-service";
import customers from "@pakshi/customers-runtime";
import { auth, openModules } from "@repo/module-fixture";
import { openDatabase } from "@repo/runtime-context";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";

import { makeSubscriptions } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      LIMITER: RateLimit;
    }
  }
}

const january = 1_735_689_600_000;
const february = 1_738_368_000_000;
const march = 1_740_787_200_000;

const bindings = { db: env.DB, files: env.FILES, limiter: env.LIMITER };
const visit = { waitUntil: () => {}, callSite: null };

/** Opens a site with Access installed, and Subscriptions beside it until that is a module too. */
const library = Effect.gen(function* () {
  const { release, call } = yield* openModules(bindings, { modules: [auth, customers, access] });
  const services = yield* release.within(
    "access",
    Effect.all({
      customers: Effect.serviceOption(Customers),
      memberships: Effect.serviceOption(Memberships),
      purchases: Effect.serviceOption(Purchases),
    }),
    visit,
  );
  const people = Option.getOrThrow(services.customers);
  const subscriptions = makeSubscriptions({
    database: openDatabase(env.DB),
    customers: people,
    access: Option.getOrThrow(services.memberships),
  });
  const resources = Effect.fnUntraced(function* (userId: string, requested: string[] | null) {
    return new Set(yield* call<string[]>("access", "resources", "user:" + userId, requested));
  });
  return {
    customers: people,
    subscriptions,
    purchases: Option.getOrThrow(services.purchases),
    read: {
      resources: (userId: string) => resources(userId, null),
      hasMany: resources,
      has: (userId: string, resource: string) =>
        Effect.map(resources(userId, [resource]), (found) => found.has(resource)),
    },
  };
});

const open = Effect.fnUntraced(function* () {
  const services = yield* library;
  yield* services.subscriptions.initialize();
  return services;
});

const januaryPass = {
  checkoutId: "pass-1",
  plan: "library",
  resources: ["harbour-loop", "headland"],
  startsAt: january,
  endsAt: february,
};

const setup = Effect.gen(function* () {
  const services = yield* open();
  const customerId = yield* services.customers.resolve("listener");
  const pass = { ...januaryPass, customerId };
  const renewal = {
    ...pass,
    agreementId: "pass-1",
    checkoutId: "renewal-1",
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
        customerId: pass.customerId,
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
    const restarted = yield* open();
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
    const restarted = yield* open();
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
    const restarted = yield* open();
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

it.effect("cancellation withdraws current and prepaid periods without revoking a purchase", () =>
  Effect.gen(function* () {
    const { subscriptions, read, purchases, pass, renewal } = yield* setup;
    yield* TestClock.setTime(january);
    yield* purchases.fulfil({
      checkoutId: "audio-1",
      customerId: pass.customerId,
      resources: ["harbour-loop"],
    });
    yield* subscriptions.fulfil(pass);
    yield* subscriptions.fulfil(renewal);
    expect(yield* subscriptions.cancel("missing")).toBe(false);
    expect(yield* subscriptions.cancel("pass-1")).toBe(true);
    yield* subscriptions.fulfil(pass);
    expect(yield* read.resources("listener")).toEqual(new Set(["harbour-loop"]));
    yield* TestClock.setTime(february);
    yield* subscriptions.fulfil(renewal);
    expect(yield* read.resources("listener")).toEqual(new Set(["harbour-loop"]));
  }),
);

it.effect("cancelling one agreement leaves another pass on the same plan active", () =>
  Effect.gen(function* () {
    const { subscriptions, read, pass } = yield* setup;
    yield* TestClock.setTime(january);
    yield* subscriptions.fulfil(pass);
    yield* subscriptions.fulfil({ ...pass, checkoutId: "pass-2" });
    yield* subscriptions.cancel("pass-1");
    expect(yield* subscriptions.list("listener")).toMatchObject([
      { agreementId: "pass-1", status: "cancelled", renews: false },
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
    const restarted = yield* open();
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
    const { read } = yield* open();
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
    const { subscriptions, customers, pass, renewal, read } = yield* setup;
    yield* TestClock.setTime(january);
    const other = yield* customers.resolve("other");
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
    const { customers, subscriptions } = yield* open();
    const tables = env.DB.prepare("ALTER TABLE access_memberships RENAME TO away");
    yield* Effect.promise(() => tables.run());
    yield* TestClock.setTime(january);
    const period = { ...januaryPass, customerId: yield* customers.resolve("listener") };
    expect(Exit.isFailure(yield* Effect.exit(subscriptions.fulfil(period)))).toBe(true);
    expect(yield* subscriptions.get("pass-1")).toBeNull();

    const repaired = env.DB.prepare("ALTER TABLE away RENAME TO access_memberships");
    yield* Effect.promise(() => repaired.run());
    const restarted = yield* open();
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
