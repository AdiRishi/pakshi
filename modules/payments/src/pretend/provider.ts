import { moneyOf, proportion, sumOfMoney } from "@repo/definition/numbers/server";
import { day, dayOf } from "@repo/definition/time";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { pretendAccount } from "../provider-tools/account.ts";
import { ask, isSigned, understand } from "../provider-tools/index.ts";
import {
  NoticeForged,
  type ChargeStanding,
  type Checkout,
  type History,
  type PaymentProvider,
  type ProviderSchedules,
  ProviderRefused,
  type ProviderUnclear,
  type Payouts,
  type RefundStanding,
  type ScheduledPayment,
  type Settled,
  type Standing,
} from "../provider/index.ts";
import type { AboutProvider } from "../providers.ts";
import { endOf } from "../rules/periods.ts";
import { address, answer, secret } from "./api.ts";
import * as Bank from "./bank.ts";

const Refusal = Schema.fromJsonString(Schema.Struct({ message: Schema.String }));
const reasonIn = (text: string) =>
  Option.getOrNull(Option.map(Schema.decodeOption(Refusal)(text), ({ message }) => message));
const Notice = Schema.Struct({ id: Schema.String });
const AllCheckouts = Schema.Struct({
  checkouts: Schema.Array(Bank.Checkout),
  charges: Schema.Array(Bank.Charge),
  refunds: Schema.Array(Bank.Refund),
  failedPayouts: Bank.Mood.fields.failedPayouts,
});

/** The reference says which kind it is, so that each charge has the same label. */
const savedMethod = (reference: string) => ({
  reference,
  label: reference.startsWith("upi-") ? "Pretend UPI" : "Pretend 4242",
});

const Scheduled = Schema.NullOr(
  Schema.Struct({ schedule: Bank.Schedule, charge: Schema.NullOr(Bank.Charge) }),
);

function standingOf(checkout: Bank.Checkout, now: number): Standing {
  const { id, paidAt, arrivesAt, bounces, saves, closed, expiresAt } = checkout;
  if (paidAt !== null && arrivesAt !== null) {
    if (arrivesAt > now) return { state: "processing" };
    if (bounces) return { state: "failed", reason: { because: "declined", said: null } };
    const method = saves ? savedMethod(`${checkout.mandateMethod ?? "card"}-of-${id}`) : null;
    const amount = { minorUnits: checkout.minorUnits, currency: checkout.currency };
    return { state: "paid", amount, at: new Date(paidAt), reference: `checkout/${id}`, method };
  }
  return closed || expiresAt <= now
    ? { state: "failed", reason: { because: "nobody_paid", said: null } }
    : { state: "open" };
}

function chargeStandingOf(charge: Bank.Charge, now: number): ChargeStanding {
  const { id, method, madeAt, arrivesAt, outcome } = charge;
  if (outcome === "wants_buyer") return { state: "needs_buyer" };
  if (outcome === "revoked")
    return { state: "revoked", reason: { because: "agreement_over", said: null } };
  if (arrivesAt > now) return { state: "processing" };
  if (outcome === "declined")
    return { state: "failed", reason: { because: "declined", said: null } };
  const amount = { minorUnits: charge.minorUnits, currency: charge.currency };
  return {
    state: "paid",
    amount,
    at: new Date(madeAt),
    reference: `charge/${id}`,
    method: savedMethod(method),
  };
}

function historyOf(standing: Standing | ChargeStanding, madeAt: number) {
  if (standing.state === "processing") return { pendingSince: madeAt };
  if (standing.state === "paid") return { amount: standing.amount };
  return null;
}

/** What became of one period of a schedule. */
function scheduledPayment(
  { schedule, charge }: NonNullable<typeof Scheduled.Type>,
  due: Date,
  now: number,
): ScheduledPayment | null {
  if (!charge) return null;
  const standing = chargeStandingOf(charge, now);
  if (standing.state === "processing") return { state: "processing" };
  // Once it has stopped, nobody asks for an unpaid one again.
  if (standing.state !== "paid") return schedule.stopped ? null : { state: "retrying" };
  const { every, firstDue: from, timeZone } = schedule;
  let periods = 1;
  while (endOf({ from, periods }, every, timeZone) <= due.getTime()) periods += 1;
  const { amount, at, reference } = standing;
  const until = new Date(endOf({ from, periods }, every, timeZone));
  return { state: "paid", starts: due, until, amount, at, reference };
}

const refundStandingOf = ({ minorUnits, currency, at, fails }: Bank.Refund): RefundStanding =>
  fails
    ? { state: "failed", reason: { because: "refund_returned", said: null } }
    : { state: "done", amount: { minorUnits, currency }, at: new Date(at) };

interface PretendOptions {
  /** Answers without leaving this computer. */
  readonly bank?: Bank.PretendBank;
  /** `true` for the kind of provider where the buyer pays each renewal themselves. */
  readonly byLink?: boolean;
  /** How the real provider charges later, and what it renews by itself. */
  readonly charging?: AboutProvider["charging"];
  readonly schedules?: AboutProvider["schedules"];
  readonly key?: string;
}

/** Collects pretend money, for development and tests. It has a page where you choose what happens. */
export function pretendProvider({
  bank,
  byLink = false,
  charging,
  schedules,
  key = secret,
}: PretendOptions = {}): PaymentProvider {
  const send = (request: HttpClientRequest.HttpClientRequest) => {
    const asked = ask("The pretend bank", HttpClientRequest.bearerToken(request, key), reasonIn);
    if (!bank) return asked;
    return Effect.clockWith((clock) =>
      Effect.provideService(asked, FetchHttpClient.Fetch, async (input, init) =>
        Effect.runPromise(
          Effect.provideService(answer(bank, new Request(input, init)), Clock.Clock, clock),
        ),
      ),
    );
  };
  const get = <Value>(path: string, schema: Schema.Codec<Value, unknown>) =>
    Effect.flatMap(send(HttpClientRequest.get(`${address}${path}`)), ({ text }) =>
      understand("The pretend bank", schema, text),
    );
  const post = <Value>(path: string, body: Schema.Json, schema: Schema.Codec<Value, unknown>) =>
    Effect.flatMap(
      send(
        HttpClientRequest.post(`${address}${path}`).pipe(HttpClientRequest.bodyJsonUnsafe(body)),
      ),
      ({ ok, text }): Effect.Effect<Value, ProviderRefused | ProviderUnclear> =>
        ok
          ? understand("The pretend bank", schema, text)
          : Effect.fail(new ProviderRefused({ message: reasonIn(text) ?? "It said no." })),
    );

  const look = Effect.fn("Pretend.look")(function* ({ id }: Checkout) {
    const found = yield* get(`checkouts/${id}`, Schema.NullOr(Bank.Checkout));
    return found && standingOf(found, yield* Clock.currentTimeMillis);
  });

  const scheduling = ({
    allows,
    timeZone,
  }: NonNullable<AboutProvider["schedules"]>): ProviderSchedules => ({
    timeZone,
    supports: ({ amount }) => allows(amount),
    start: Effect.fn("Pretend.startSchedule")(function* (schedule) {
      const { id, amount, method, every, firstDue } = schedule;
      const { minorUnits, currency } = amount;
      const body = { id, minorUnits, currency, method: method.reference, every, timeZone };
      yield* post("schedules", { ...body, firstDue: firstDue.getTime() }, Schema.Struct({}));
      return id;
    }),
    read: Effect.fn("Pretend.readSchedule")(function* ({ id, due }) {
      const found = yield* get(`schedules/${id}/${due.getTime()}`, Scheduled);
      if (!found) return null;
      const payment = scheduledPayment(found, due, yield* Clock.currentTimeMillis);
      return { reference: id, state: found.schedule.stopped ? "stopped" : "active", payment };
    }),
    stop: (reference) =>
      post(`schedules/${reference}/stop`, {}, Schema.Struct({})).pipe(
        Effect.catchTag("ProviderRefused", Effect.die),
        Effect.asVoid,
      ),
  });

  return {
    name: "Pretend",
    account: pretendAccount,
    least: () => 30,
    renewals: byLink
      ? { kind: "by_link" }
      : {
          kind: "automatic",
          most: null,
          savesForNothing: true,
          takesHours: () => 0,
          ...charging,
        },
    ...(schedules && { schedules: scheduling(schedules) }),
    refunds: true,
    open: Effect.fn("Pretend.open")(function* (checkout: Checkout) {
      const { id, amount, lines, buyer, returnUrl, expiresAt, agreement } = checkout;
      const body = {
        id,
        minorUnits: amount.minorUnits,
        currency: amount.currency,
        title: lines.map(({ title }) => title).join(", "),
        returnUrl,
        email: buyer.email,
        expiresAt: expiresAt.getTime(),
        ...(checkout.quotedAt !== undefined && { quotedAt: checkout.quotedAt }),
        saves: agreement !== null,
        ...(checkout.mandateMethod && { mandateMethod: checkout.mandateMethod }),
      };
      yield* post("checkouts", body, Bank.Checkout);
      const url = new URL(`/pakshi/pretend/${id}`, returnUrl).href;
      return { entrance: { kind: "redirect", url }, reference: null } as const;
    }),
    look,
    close: Effect.fn("Pretend.close")(function* (checkout: Checkout) {
      const { closes } = yield* post(
        `checkouts/${checkout.id}/close`,
        {},
        Schema.Struct({ closes: Schema.Boolean }),
      ).pipe(Effect.catchTag("ProviderRefused", Effect.die));
      const standing = yield* look(checkout);
      if (!standing)
        return { state: "failed", reason: { because: "nobody_paid", said: null } } as const;
      if (standing.state !== "open" || closes) return standing;
      const lateUntil = new Date(checkout.expiresAt.getTime() + day);
      return { state: "abandoned", lateUntil } as const;
    }),
    charge: Effect.fn("Pretend.charge")(function* ({ id, amount, method }) {
      const body = {
        id,
        minorUnits: amount.minorUnits,
        currency: amount.currency,
        method: method.reference,
      };
      const made = yield* post("charges", body, Bank.Charge);
      return chargeStandingOf(made, yield* Clock.currentTimeMillis);
    }),
    lookCharge: Effect.fn("Pretend.lookCharge")(function* ({ id }) {
      const found = yield* get(`charges/${id}`, Schema.NullOr(Bank.Charge));
      return found && chargeStandingOf(found, yield* Clock.currentTimeMillis);
    }),
    forget: () => Effect.void,
    refund: Effect.fn("Pretend.refund")(function* ({ id, payment, amount }) {
      const body = { id, payment, minorUnits: amount.minorUnits, currency: amount.currency };
      return refundStandingOf(yield* post("refunds", body, Bank.Refund));
    }),
    lookRefund: Effect.fn("Pretend.lookRefund")(function* ({ id }) {
      const found = yield* get(`refunds/${id}`, Schema.NullOr(Bank.Refund));
      return found && refundStandingOf(found);
    }),
    takenBack: Effect.fn("Pretend.takenBack")(function* (payment: string) {
      const all = yield* get("refunds", Schema.Array(Bank.Refund));
      // Stripe and Razorpay list refunds before disputes too.
      return [
        ...all.filter(({ why }) => why === "refund"),
        ...all.filter(({ why }) => why === "dispute"),
      ]
        .filter((one) => one.payment === payment && !one.fails)
        .map(({ id, minorUnits, currency, why, at, decided }) => ({
          id,
          why,
          decided,
          amount: { minorUnits, currency },
          at: new Date(at),
        }));
    }),
    history: Effect.fn("Pretend.history")(function* (since: Date) {
      const { checkouts, charges, refunds } = yield* get("history", AllCheckouts);
      const from = since.getTime();
      const now = yield* Clock.currentTimeMillis;
      const paid: History["paid"] = [
        ...checkouts.flatMap((checkout) => {
          const { id, madeAt, quotedAt, email } = checkout;
          if (madeAt < from) return [];
          const outcome = historyOf(standingOf(checkout, now), madeAt);
          if (!outcome) return [];
          return [
            {
              id,
              reference: null,
              email,
              payment: `checkout/${id}`,
              ...(quotedAt !== undefined && { quotedAt }),
              ...outcome,
            },
          ];
        }),
        ...charges.flatMap((charge) => {
          const { id, madeAt, scheduled } = charge;
          if (madeAt < from || scheduled) return [];
          const outcome = historyOf(chargeStandingOf(charge, now), madeAt);
          if (!outcome) return [];
          return [
            {
              id,
              reference: null,
              email: null,
              payment: `charge/${id}`,
              ...outcome,
            },
          ];
        }),
      ];
      const back = refunds.filter(({ at, fails }) => at >= from && !fails);
      return { paid, takenBack: [...new Set(back.map(({ payment }) => payment))] };
    }),
    /** Every midnight, what arrived until then is paid out, less one percent. */
    payouts: Effect.fn("Pretend.payouts")(function* ({ since }: { readonly since: Date }) {
      const { checkouts, charges, refunds, failedPayouts } = yield* get("history", AllCheckouts);
      const now = yield* Clock.currentTimeMillis;
      const settled = (one: Omit<Settled, "payout" | "fee" | "title">, at: number): Settled[] => {
        const midnight = (Math.floor(at / day) + 1) * day;
        if (midnight > now) return [];
        const payout = { id: `PAYOUT ${dayOf(midnight, "UTC")}`, at: new Date(midnight) };
        const fee = Math.max(0, proportion(one.amount.minorUnits, 1, 100, "half-up"));
        return [{ ...one, fee, title: null, payout }];
      };
      const paid = (id: string, { minorUnits, currency }: Bank.Charge | Bank.Checkout) => ({
        id,
        kind: "payment" as const,
        payment: id,
        refund: null,
        amount: { minorUnits, currency },
      });
      const all = [
        ...checkouts.flatMap((one) =>
          one.arrivesAt === null || one.bounces || one.minorUnits === 0
            ? []
            : settled(paid(`checkout/${one.id}`, one), one.arrivesAt),
        ),
        ...charges.flatMap((one) =>
          one.outcome === "paid" ? settled(paid(`charge/${one.id}`, one), one.arrivesAt) : [],
        ),
        ...refunds.flatMap(({ id, payment, minorUnits, currency, at, fails }) => {
          const amount = { minorUnits: -minorUnits, currency };
          return fails ? [] : settled({ id, kind: "back", payment, refund: id, amount }, at);
        }),
      ];
      const isFailed = ({ payout }: Settled) => failedPayouts.includes(payout.id);
      const failed = Map.groupBy(all.filter(isFailed), ({ payout }) => payout.id);
      return {
        settled: all.filter(
          (one) => !isFailed(one) && new Date(one.payout.at).getTime() >= since.getTime(),
        ),
        failed: [...failed].flatMap(([id, items]) => {
          const [first] = items;
          if (!first) return [];
          const { currency } = first.amount;
          const parts = items.map(({ amount, fee }) =>
            moneyOf(amount.minorUnits, amount.currency).minus(moneyOf(fee, amount.currency)),
          );
          const amount = { currency, minorUnits: sumOfMoney(currency, parts).units };
          return {
            id,
            amount,
            paidOutAt: first.payout.at,
            at: null,
            said: "This account is closed.",
          };
        }),
        until: new Date(now),
      } satisfies Payouts;
    }),
    readNotice: Effect.fn("Pretend.readNotice")(function* ({ headers, body }) {
      const signature = headers.get("pretend-signature") ?? "";
      if (!(yield* isSigned(Redacted.make(secret), signature, body)))
        return yield* new NoticeForged({ message: "Somebody else sent this." });
      return yield* understand("The pretend bank", Notice, body).pipe(
        Effect.catchTag("ProviderUnclear", () => Effect.succeed(null)),
      );
    }),
    asksToReadNotices: false,
    thanks: "",
    check: Effect.asVoid(get("account", Schema.Struct({}))),
  };
}
