import { sumOf } from "@repo/definition/numbers/server";
import { day } from "@repo/definition/time";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";

import { mandateMethods } from "../provider/index.ts";
import { periods } from "../rules/periods.ts";
import type { Store } from "./store.ts";

/** What the pretend bank writes down. Times are milliseconds since 1970. */
export const Checkout = Schema.Struct({
  id: Schema.String,
  minorUnits: Schema.Int,
  currency: Schema.String,
  title: Schema.String,
  returnUrl: Schema.String,
  email: Schema.NullOr(Schema.String),
  expiresAt: Schema.Int,
  /** Keeps the card for later. */
  saves: Schema.Boolean,
  mandateMethod: Schema.optionalKey(Schema.Literals(mandateMethods)),
  quotedAt: Schema.optionalKey(Schema.Int),
  madeAt: Schema.Int,
  closed: Schema.Boolean,
  /** The buyer paid then. */
  paidAt: Schema.NullOr(Schema.Int),
  /** The money is there or not from then on. */
  arrivesAt: Schema.NullOr(Schema.Int),
  bounces: Schema.Boolean,
});
export type Checkout = typeof Checkout.Type;

export const Charge = Schema.Struct({
  id: Schema.String,
  minorUnits: Schema.Int,
  currency: Schema.String,
  method: Schema.String,
  madeAt: Schema.Int,
  arrivesAt: Schema.Int,
  outcome: Schema.Literals(["paid", "declined", "wants_buyer", "revoked"]),
  /** The bank made it by itself, so it has no name of Pakshi's. */
  scheduled: Schema.optionalKey(Schema.Boolean),
});
export type Charge = typeof Charge.Type;

/** A plan that the bank charges by itself. */
export const Schedule = Schema.Struct({
  id: Schema.String,
  minorUnits: Schema.Int,
  currency: Schema.String,
  method: Schema.String,
  every: Schema.Literals(periods),
  firstDue: Schema.Int,
  timeZone: Schema.String,
  stopped: Schema.Boolean,
});
export type Schedule = typeof Schedule.Type;

export const Refund = Schema.Struct({
  id: Schema.String,
  payment: Schema.String,
  minorUnits: Schema.Int,
  currency: Schema.String,
  why: Schema.Literals(["refund", "dispute"]),
  /** Pakshi asked for it, and wrote its own name on it. */
  ours: Schema.Boolean,
  at: Schema.Int,
  fails: Schema.Boolean,
  /** How a dispute ended. */
  decided: Schema.NullOr(Schema.Literals(["won", "lost"])),
});
export type Refund = typeof Refund.Type;

/** How the bank treats what comes next. */
export const Mood = Schema.Struct({
  charges: Schema.Literals(["paid", "declined", "wants_buyer", "revoked"]),
  /** Days until the money of a charge arrives. */
  chargeDays: Schema.Int,
  refunds: Schema.Literals(["done", "refused", "bounce"]),
  /** It can't close a page, so that money can still come a day later. */
  closes: Schema.Boolean,
  /** `false` if it never answers. */
  answers: Schema.Boolean,
  /** The payouts that the owner's bank sent back, by their ID. */
  failedPayouts: Schema.Array(Schema.String),
});
export type Mood = typeof Mood.Type;
const calm: Mood = {
  charges: "paid",
  chargeDays: 0,
  refunds: "done",
  closes: true,
  answers: true,
  failedPayouts: [],
};

const text = <Value>(schema: Schema.Codec<Value, unknown>) => {
  const json = Schema.fromJsonString(schema);
  const decode = Schema.decodeUnknownSync(json);
  return { read: (stored: string) => decode(stored), write: Schema.encodeSync(json) };
};
const checkouts = text(Checkout);
const charges = text(Charge);
const refunds = text(Refund);
const schedules = text(Schedule);
const moods = text(Mood);

/** A bank that exists only here. It keeps its own books, so a test can compare them with Pakshi's. */
export function pretendBank(store: Store) {
  const mood = Effect.map(store.get("mood", "now"), (found) =>
    found === null ? calm : moods.read(found),
  );
  const findCheckout = (id: string) =>
    Effect.map(store.get("checkout", id), (found) => found && checkouts.read(found));
  const findCharge = (id: string) =>
    Effect.map(store.get("charge", id), (found) => found && charges.read(found));

  const findSchedule = (id: string) =>
    Effect.map(store.get("schedule", id), (found) => found && schedules.read(found));

  /** Changes a checkout, and looks again if somebody was faster. */
  const changeCheckout = (
    id: string,
    change: (checkout: Checkout) => Checkout | null,
  ): Effect.Effect<boolean, SqlError> =>
    Effect.gen(function* () {
      const was = yield* store.get("checkout", id);
      const next = was === null ? null : change(checkouts.read(was));
      if (was === null || next === null) return false;
      if (yield* store.change("checkout", id, was, checkouts.write(next))) return true;
      return yield* changeCheckout(id, change);
    });

  /** The buyer pays on the bank's page. `false` if the page is closed. */
  const pay = (
    id: string,
    { days = 0, bounces = false }: { readonly days?: number; readonly bounces?: boolean } = {},
  ) =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      changeCheckout(id, (checkout) =>
        checkout.closed || checkout.paidAt !== null
          ? null
          : { ...checkout, paidAt: now, arrivesAt: now + days * day, bounces },
      ),
    );

  const paymentsMade = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const bought = (yield* store.all("checkout")).map(checkouts.read);
    const charged = (yield* store.all("charge")).map(charges.read);
    return [
      ...bought.flatMap(({ id, minorUnits, currency, arrivesAt, bounces }) =>
        arrivesAt !== null && arrivesAt <= now && !bounces
          ? [{ reference: `checkout/${id}`, minorUnits, currency }]
          : [],
      ),
      ...charged.flatMap(({ id, minorUnits, currency, arrivesAt, outcome }) =>
        outcome === "paid" && arrivesAt <= now
          ? [{ reference: `charge/${id}`, minorUnits, currency }]
          : [],
      ),
    ];
  });
  const refundsMade = Effect.map(store.all("refund"), (all) => all.map(refunds.read));

  const refund = Effect.fnUntraced(function* (refund: Omit<Refund, "at" | "decided">) {
    const paid = (yield* paymentsMade).find(({ reference }) => reference === refund.payment);
    const back = (yield* refundsMade)
      .filter(
        ({ payment, fails, id, decided }) =>
          payment === refund.payment && !fails && decided !== "won" && id !== refund.id,
      )
      .map(({ minorUnits }) => minorUnits);
    if (!paid || sumOf([...back, refund.minorUnits]) > paid.minorUnits) return false;
    const at = yield* Clock.currentTimeMillis;
    yield* store.add("refund", refund.id, refunds.write({ ...refund, at, decided: null }));
    return true;
  });

  const changeRefund = Effect.fnUntraced(function* (
    id: string,
    changes: Partial<Pick<Refund, "fails" | "decided">>,
  ) {
    const was = yield* store.get("refund", id);
    if (was !== null)
      yield* store.change("refund", id, was, refunds.write({ ...refunds.read(was), ...changes }));
  });

  return {
    mood,
    findCheckout,
    findCharge,
    findRefund: (id: string) =>
      Effect.map(store.get("refund", id), (found) => {
        const refund = found && refunds.read(found);
        // Like Stripe and Razorpay, it can't look for one from the dashboard by our names.
        return refund && refund.ours ? refund : null;
      }),
    openCheckout: (checkout: Checkout) =>
      store.add("checkout", checkout.id, checkouts.write(checkout)),
    closeCheckout: (id: string) =>
      changeCheckout(id, (checkout) =>
        checkout.paidAt === null && !checkout.closed ? { ...checkout, closed: true } : null,
      ),
    makeCharge: (charge: Charge) => store.add("charge", charge.id, charges.write(charge)),
    findSchedule,
    openSchedule: (schedule: Schedule) =>
      store.add("schedule", schedule.id, schedules.write(schedule)),
    stopSchedule: Effect.fnUntraced(function* (id: string) {
      const one = yield* findSchedule(id);
      if (one)
        yield* store.change(
          "schedule",
          id,
          schedules.write(one),
          schedules.write({ ...one, stopped: true }),
        );
    }),
    paymentsMade,
    refundsMade,
    refund,
    checkoutsMade: Effect.map(store.all("checkout"), (all) => all.map(checkouts.read)),
    chargesMade: Effect.map(store.all("charge"), (all) => all.map(charges.read)),

    // What people do, and not Pakshi.
    pay,
    feel: Effect.fnUntraced(function* (change: Partial<Mood>) {
      const was = moods.write(yield* mood);
      yield* store.add("mood", "now", was);
      yield* store.change("mood", "now", was, moods.write({ ...(yield* mood), ...change }));
    }),
    /** The buyer asks their bank for the money, or staff give it back in the bank's dashboard. */
    takeBack: (payment: string, why: Refund["why"], minorUnits: number, currency: string) =>
      refund({
        id: crypto.randomUUID(),
        payment,
        minorUnits,
        currency,
        why,
        ours: false,
        fails: false,
      }),
    /** The buyer's bank sends a refund back that had arrived there. */
    returnRefund: (id: string) => changeRefund(id, { fails: true }),
    /** The bank says who gets the money of a dispute. */
    decide: (id: string, decided: "won" | "lost") => changeRefund(id, { decided }),
  };
}
export type PretendBank = ReturnType<typeof pretendBank>;
