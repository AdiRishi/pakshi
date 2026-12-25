import { Access } from "@repo/access";
import { Records, refusalOf } from "@repo/data";
import type { Refusal, RuleBroken } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { actAt } from "../act.ts";
import { again, Books } from "../books/books.ts";
import type { Attempt, Payment } from "../books/rows.ts";
import {
  type Charge,
  type ChargeStanding,
  type Checkout,
  type PaymentProvider,
  ProviderUnclear,
  type Standing,
} from "../provider/index.ts";
import { Providers } from "../providers.ts";
import { periodWhileCharging } from "../renewing/calendar.ts";
import { deliver, sendBack, type Arrived } from "./arrive.ts";
import { giveUp } from "./failed.ts";
import { reasonFor, saveSubscription } from "./plan.ts";

const minute = 60_000;
/** Money can come days later, so it looks for as long as anything can still change. */
const looksAfter = [1, 5, 15, 60].map((minutes) => minutes * minute);
const lookAfter = (looks: number) => looksAfter[looks] ?? 4 * 60 * minute;
/** After this many looks without an answer, staff hear of it. */
const patience = 5;

const AskedAmount = Schema.Struct({ minor: Schema.Int, currency: Schema.String });
const AskedBuyer = Schema.Struct({
  email: Schema.NullOr(Schema.String),
  name: Schema.NullOr(Schema.String),
});
const AskedCheckout = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.String,
    amount: AskedAmount,
    lines: Schema.Array(Schema.Struct({ title: Schema.String, amount: AskedAmount })),
    buyer: AskedBuyer,
    returnUrl: Schema.String,
    expiresAt: Schema.toCodecJson(Schema.Date),
    language: Schema.String,
    agreement: Schema.NullOr(
      Schema.Struct({
        every: Schema.Literals(["month", "year"]),
        amount: AskedAmount,
        most: AskedAmount,
        description: Schema.String,
      }),
    ),
    reference: Schema.NullOr(Schema.String),
  }) satisfies Schema.Codec<Checkout, unknown>,
);
const AskedCharge = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.String,
    amount: AskedAmount,
    description: Schema.String,
    method: Schema.Struct({ reference: Schema.String, label: Schema.String }),
    buyer: AskedBuyer,
  }) satisfies Schema.Codec<Charge, unknown>,
);
const readCheckout = Schema.decodeSync(AskedCheckout);
const readCharge = Schema.decodeEffect(AskedCharge);
export const checkoutOf = ({ asked, theirs }: Attempt): Checkout => ({
  ...readCheckout(asked),
  reference: theirs,
});

/** Asks how it stands. A charge that the provider never heard of is made now, under its name. */
const look = Effect.fnUntraced(function* (provider: PaymentProvider, attempt: Attempt) {
  if (attempt.kind !== "charge") return yield* provider.look(checkoutOf(attempt));
  const charge = yield* Effect.orDie(readCharge(attempt.asked));
  const known = yield* provider.lookCharge(charge);
  if (known) return known;
  if (attempt.state === "asked") return yield* provider.charge(charge);
  return yield* new ProviderUnclear({
    message: `${provider.name} no longer finds this charge.`,
    keyRefused: false,
  });
});

/** What a page wants to know: whether the money is there, on its way, or didn't come. */
export type Outcome = "paid" | "processing" | "open" | "failed" | "unknown";

/**
 * Looks at one attempt and does what follows from the answer. A notice, a buyer who comes back and
 * the clock all lead here, and it can run as often as it likes. `scheduled` is the clock, which then
 * looks again later.
 */
export const settle = (id: string, { scheduled = false }: { readonly scheduled?: boolean } = {}) =>
  again(
    Effect.gen(function* () {
      const books = yield* Books;
      const attempt = yield* books.attempt(id);
      if (!attempt || attempt.lookAt === null) return outcomeOf(attempt);
      const provider = yield* (yield* Providers).get(attempt.provider).pipe(Effect.result);
      if (provider._tag === "Failure") return yield* postpone(books, attempt, provider.failure);
      if (provider.success.account !== attempt.account)
        return yield* postpone(books, attempt, {
          message: `It was opened with the account ${attempt.account}, and the keys are for ${provider.success.account}. Set the old keys again until it is over.`,
          keyRefused: true,
        });
      const standing = yield* look(provider.success, attempt).pipe(Effect.result);
      if (standing._tag === "Failure") {
        if (standing.failure._tag === "ProviderUnclear")
          return yield* postpone(books, attempt, standing.failure);
        return yield* record(books, attempt, { state: "failed", reason: standing.failure.message });
      }
      if (standing.success === null || standing.success.state === "open")
        return yield* waitForBuyer(books, provider.success, attempt, scheduled);
      return yield* record(books, attempt, standing.success);
    }),
  );

const outcomeOf = (attempt: Attempt | null): Outcome =>
  attempt?.state === "paid" ? "paid" : "failed";

/** Nobody knows, so nothing changes, and staff hear of it if that goes on. */
const postpone = Effect.fnUntraced(function* (
  { batch, now, update, attemptUnchanged, askStaff }: Books,
  attempt: Attempt,
  { message, keyRefused }: { readonly message: string; readonly keyRefused: boolean },
) {
  const looks = attempt.looks + 1;
  const lookAt = now + lookAfter(attempt.looks);
  yield* batch([
    attemptUnchanged(attempt),
    update("payments_attempts", attempt.id, { looks, lookAt }),
    yield* actAt("attempt", attempt.id, lookAt),
    ...(keyRefused || looks >= patience
      ? [
          askStaff(
            `attempt:${attempt.id}`,
            { payment: attempt.paymentId, subscription: attempt.subscriptionId },
            `Pakshi can't find out whether this was paid. ${message}`,
          ),
        ]
      : []),
  ]);
  return "unknown" as const;
});

const waitForBuyer = Effect.fnUntraced(function* (
  books: Books,
  provider: PaymentProvider,
  attempt: Attempt,
  scheduled: boolean,
) {
  const { batch, now, update, attemptUnchanged } = books;
  const payment = attempt.paymentId === null ? null : yield* books.payment(attempt.paymentId);
  const isOver =
    payment?.state === "closed" || (attempt.expiresAt !== null && attempt.expiresAt <= now);
  if (isOver) return yield* close(books, provider, attempt);
  if (!scheduled) return "open";
  const lookAt = Math.min(now + lookAfter(attempt.looks), attempt.expiresAt ?? Infinity);
  yield* batch([
    attemptUnchanged(attempt),
    update("payments_attempts", attempt.id, { looks: attempt.looks + 1, lookAt }),
    yield* actAt("attempt", attempt.id, lookAt),
  ]);
  return "open" as const;
});

/** Stops the page of a checkout. The buyer can be faster, and then that counts. */
export const close = Effect.fnUntraced(function* (
  books: Books,
  provider: PaymentProvider,
  attempt: Attempt,
) {
  const standing = yield* provider.close(checkoutOf(attempt)).pipe(Effect.result);
  if (standing._tag === "Failure") return yield* postpone(books, attempt, standing.failure);
  if (standing.success.state === "open")
    return yield* postpone(books, attempt, {
      message: `${provider.name} didn't close its page.`,
      keyRefused: false,
    });
  return yield* record(books, attempt, standing.success);
});

type Answer = Exclude<Standing | ChargeStanding, { state: "open" }>;

const record = Effect.fnUntraced(function* (books: Books, attempt: Attempt, answer: Answer) {
  const { batch, now, update, attemptUnchanged, solved } = books;
  const payment = attempt.paymentId === null ? null : yield* books.payment(attempt.paymentId);
  const known = solved(`attempt:${attempt.id}`);
  switch (answer.state) {
    case "paid": {
      const { reference, method } = answer;
      const arrived = { attempt, at: answer.at.getTime(), reference, method };
      yield* attempt.kind === "card" ? saveCard(books, arrived) : receive(books, arrived, payment);
      return "paid" as const;
    }
    case "processing": {
      const lookAt = now + lookAfter(attempt.looks);
      const written = [
        attemptUnchanged(attempt),
        known,
        update("payments_attempts", attempt.id, {
          state: "processing",
          looks: attempt.looks + 1,
          lookAt,
        }),
        yield* actAt("attempt", attempt.id, lookAt),
        ...(payment && attempt.state !== "processing" ? yield* onItsWay(books, payment) : []),
      ];
      const held = payment ? yield* holdLonger(books, payment, now + 14 * 24 * 60 * minute) : [];
      yield* batch([...written, ...held]).pipe(
        // Somebody else has the place. If it isn't free when the money comes, the money goes back.
        Effect.catchIf(
          (error) => broken(error) && refusalOf(error) !== undefined,
          () => batch(written),
        ),
      );
      return "processing" as const;
    }
    case "abandoned": {
      const until = answer.lateUntil.getTime();
      const isOver = until <= now;
      const lookAt = Math.min(now + lookAfter(attempt.looks), until);
      if (isOver) {
        yield* batch([
          known,
          ...(yield* giveUp(books, attempt, payment, { reason: "Nobody paid." })),
        ]);
        return "failed" as const;
      }
      yield* batch([
        attemptUnchanged(attempt),
        known,
        update("payments_attempts", attempt.id, {
          state: "late",
          looks: attempt.looks + 1,
          lookAt,
          expiresAt: until,
        }),
        yield* actAt("attempt", attempt.id, lookAt),
      ]);
      return "failed" as const;
    }
    case "failed":
    case "needs_buyer":
    case "revoked": {
      const failure =
        answer.state === "needs_buyer"
          ? ({ reason: "The bank wants the buyer to approve it.", needsBuyer: true } as const)
          : answer.state === "revoked"
            ? ({ reason: answer.reason, revoked: true } as const)
            : { reason: answer.reason };
      yield* batch([known, ...(yield* giveUp(books, attempt, payment, failure))]);
      return "failed" as const;
    }
  }
});

const broken = (error: { readonly _tag: string }): error is RuleBroken =>
  error._tag === "RuleBroken";

/** Delivers what was paid, or gives the money back if that is no longer possible. */
const receive = Effect.fnUntraced(function* (
  books: Books,
  arrived: Arrived,
  payment: Payment | null,
) {
  if (!payment) return yield* Effect.die(new Error(`Attempt ${arrived.attempt.id} pays nothing.`));
  const { batch, solved } = books;
  const known = solved(`attempt:${arrived.attempt.id}`);
  const giveBack = (why: string) =>
    Effect.flatMap(sendBack(books, payment, arrived, why), (all) => batch([known, ...all]));
  yield* deliver(books, payment, arrived, arrived.attempt.deal ?? payment.deal).pipe(
    Effect.flatMap((all) => batch([known, ...all])),
    Effect.catchIf(
      (error) => !broken(error) || refusalOf(error) !== undefined,
      (error) => {
        if (error._tag === "SqlError") return Effect.fail(error);
        if (error._tag === "NotAsAgreed") return giveBack(error.why);
        const refusal: Refusal | undefined = broken(error) ? refusalOf(error) : error;
        return refusal?.code === "full" || refusal?.code === "duplicate"
          ? giveBack("the place was gone")
          : giveBack(`it can't be delivered any more. ${refusal?.message ?? ""}`.trim());
      },
    ),
  );
});

/** The buyer has paid, and the bank takes its time. Their place is kept, and nothing else renews. */
const onItsWay = Effect.fnUntraced(function* (books: Books, payment: Payment) {
  const { update, unchanged, tell } = books;
  // The clock asked for this charge, and that is written down already.
  if (payment.state === "processing") return yield* keepAccess(books, payment);
  if (payment.state !== "open" && payment.state !== "agreed") return [];
  const about = { payment: payment.id, subscription: payment.subscriptionId };
  return [
    unchanged("payments", payment),
    update("payments", payment.id, { state: "processing" }),
    tell(about, "The money is on its way from the bank."),
    ...(yield* keepAccess(books, payment)),
  ];
});

export const holdLonger = Effect.fnUntraced(function* (
  { update }: Books,
  payment: Payment,
  until: number,
) {
  if (!payment.creates.length) return [];
  const records = yield* Records;
  return [
    update("payments", payment.id, { heldUntil: until }),
    ...(yield* records
      .keep(payment.creates, { until: new Date(until), by: holderOf(payment) })
      .pipe(Effect.catchTag("Refusal", () => Effect.succeed([])))),
  ];
});
export const holderOf = ({ accountId, guest, buyerEmail, id }: Payment) =>
  accountId ?? guest ?? buyerEmail ?? id;

const keepAccess = Effect.fnUntraced(function* (books: Books, payment: Payment) {
  const one =
    payment.subscriptionId === null ? null : yield* books.subscription(payment.subscriptionId);
  if (one?.state !== "active" || one.accountId === null || !one.opens) return [];
  const access = yield* Access;
  return yield* access.change(
    reasonFor(one.accountId, one.id),
    periodWhileCharging(one, books.now),
  );
});

/** The buyer gave another card for later. Nothing was charged. */
const saveCard = Effect.fnUntraced(function* (books: Books, { attempt, at, method }: Arrived) {
  const one =
    attempt.subscriptionId === null ? null : yield* books.subscription(attempt.subscriptionId);
  const isOver = !one || one.state === "ended" || one.state === "replaced";
  yield* books.batch([
    books.attemptUnchanged(attempt),
    books.update("payments_attempts", attempt.id, { state: "paid", paidAt: at, lookAt: null }),
    ...(isOver || !method
      ? []
      : [
          books.unchanged("payments_subscriptions", one),
          ...(yield* saveSubscription(books, one, {
            provider: attempt.provider,
            account: attempt.account,
            method,
            needsBuyer: false,
          })),
          books.tell({ subscription: one.id }, `The buyer changed the card to ${method.label}.`),
        ]),
  ]);
});
