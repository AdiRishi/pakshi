import {
  wireDate,
  type Amount,
  type ChargeAnswer,
  type CheckoutAnswer,
  type Json,
  type ProviderQuestion,
  type RefundAnswer,
  type SitePaymentProvider,
} from "@repo/definition";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { moneyText } from "../money-text.ts";
import { accountNamed } from "../provider-tools/account.ts";
import { patience } from "../provider-tools/ask.ts";
import { forStaff } from "../provider-tools/for-staff.ts";
import {
  type ChargeStanding,
  type Checkout,
  NoticeForged,
  type PaymentProvider,
  ProviderRefused,
  ProviderUnclear,
  type Reason,
  type RefundStanding,
  type SavedMethod,
  type Standing,
} from "../provider/index.ts";
import * as Answers from "./answers.ts";

/** A bank can answer days later. Razorpay asks one for five days, and mIPS says nothing about it. */
const lateMillis = 5 * 86_400_000;

interface Options {
  readonly about: SitePaymentProvider;
  /** The owner's keys, by the names in `about.secrets`. */
  readonly secrets: { readonly [name: string]: Redacted.Redacted };
  /** Has the function answer that the question names. It fails if the function throws. */
  readonly run: (input: {
    readonly question: ProviderQuestion;
    readonly secrets: { readonly [name: string]: string };
  }) => Effect.Effect<Json, { readonly message: string }>;
}

/**
 * Lets the engine work with a provider by another author. The author only says what the company
 * says. What our own providers have to think of is here: that an amount is the one that was asked
 * for, that a no is believed only if the company doesn't have the payment, and whether it's the key.
 */
export function siteProvider({ about, secrets, run }: Options): PaymentProvider {
  const { title, renewals, refunds, notices, least, testKeys } = about;
  const keys = Object.fromEntries(
    Object.entries(secrets).map(([name, value]) => [name, Redacted.value(value).trim()]),
  );
  /** An author's error can repeat a key. A short one, such as a merchant's number, isn't secret. */
  const said = (words: string) =>
    forStaff(
      Object.values(keys)
        .filter((key) => key.length >= 8)
        .reduce((text, key) => text.replaceAll(key, "(key)"), words),
    );
  const unclear = (words: string, keyRefused = false) =>
    new ProviderUnclear({ message: `${title}: ${said(words)}`, keyRefused });
  const refused = (words: string) =>
    new ProviderRefused({ message: `${title} says: ${said(words)}` });

  const ask = <Answer>(
    question: ProviderQuestion,
    answer: Schema.Codec<Answer, unknown>,
  ): Effect.Effect<Answer, ProviderUnclear> =>
    run({ question, secrets: keys }).pipe(
      Effect.catch(({ message }) =>
        question.ask === "check"
          ? unclear(message)
          : // If the owner has to change a key, staff hear that instead, and at once.
            checkKeys.pipe(
              Effect.catchIf(
                ({ keyRefused }) => !keyRefused,
                () => Effect.void,
              ),
              Effect.andThen(unclear(message)),
            ),
      ),
      Effect.timeoutOrElse({
        duration: patience,
        orElse: () => unclear(`It did not answer in ${patience}.`),
      }),
      Effect.flatMap((found) =>
        Effect.mapError(Schema.decodeEffect(answer)(found), ({ message }) =>
          unclear(`Pakshi can't read what "${question.ask}" returned. ${message}`),
        ),
      ),
    );

  const checkKeys = Effect.suspend(() =>
    ask({ ask: "check", about: null }, Answers.RefusalOrNothing),
  ).pipe(Effect.flatMap((answer) => (answer ? unclear(answer.refused, true) : Effect.void)));

  /** Money that isn't what was asked for is never accepted. */
  const asAsked = <Checked>(asked: Amount, has: Amount, answer: Checked) =>
    has.minor === asked.minor && has.currency === asked.currency
      ? Effect.succeed(answer)
      : unclear(`It has ${moneyText(has, "en")} here, and not ${moneyText(asked, "en")}.`);

  const reasonOf = (because: Reason["because"], words: string | null | undefined): Reason => ({
    because,
    said: words == null ? null : said(words),
  });

  type Kept = Extract<CheckoutAnswer | ChargeAnswer, { state: "processing" | "paid" | "failed" }>;
  const standingOf = Effect.fnUntraced(function* (asked: Amount, answer: Kept) {
    switch (answer.state) {
      case "processing":
        return { state: "processing" } as const;
      case "failed":
        return {
          state: "failed",
          reason: reasonOf(answer.because == null ? "nobody_paid" : "declined", answer.because),
        } as const;
      case "paid": {
        const { at, reference, method = null } = answer;
        return yield* asAsked(asked, answer.amount, {
          state: "paid",
          at,
          reference,
          method,
        } as const);
      }
    }
  });

  const written = (checkout: Checkout) => ({
    ...checkout,
    expiresAt: wireDate(checkout.expiresAt),
  });

  const look = Effect.fn("SiteProvider.look")(function* (
    checkout: Checkout,
  ): Effect.fn.Return<Standing | null, ProviderUnclear> {
    const answer = yield* ask({ ask: "look", about: written(checkout) }, Answers.KnownCheckout);
    if (!answer || answer.state === "open") return answer;
    const standing = yield* standingOf(checkout.amount, answer);
    return standing.state === "paid" && !checkout.agreement
      ? { ...standing, method: null }
      : standing;
  });

  const chargeStandingOf = (
    { amount, method }: { readonly amount: Amount; readonly method: SavedMethod },
    answer: ChargeAnswer,
  ): Effect.Effect<ChargeStanding, ProviderUnclear> => {
    if (answer.state === "needs_buyer") return Effect.succeed(answer);
    if (answer.state === "revoked")
      return Effect.succeed({
        state: "revoked",
        reason: reasonOf("agreement_over", answer.because),
      });
    return Effect.map(standingOf(amount, answer), (standing) =>
      standing.state === "paid" ? { ...standing, method: standing.method ?? method } : standing,
    );
  };
  const lookCharge: PaymentProvider["lookCharge"] = Effect.fn("SiteProvider.lookCharge")(
    function* (charge) {
      const answer = yield* ask({ ask: "lookCharge", about: charge }, Answers.KnownCharge);
      return answer && (yield* chargeStandingOf(charge, answer));
    },
  );

  const refundStandingOf = (
    asked: Amount,
    answer: RefundAnswer,
  ): Effect.Effect<RefundStanding, ProviderUnclear> => {
    if (answer.state === "processing") return Effect.succeed(answer);
    if (answer.state === "done")
      return asAsked(asked, answer.amount, { state: "done", at: answer.at });
    return Effect.succeed({
      state: "failed",
      reason: reasonOf("refund_returned", answer.because),
    });
  };
  const lookRefund: PaymentProvider["lookRefund"] = Effect.fn("SiteProvider.lookRefund")(
    function* (refund) {
      const answer = yield* ask({ ask: "lookRefund", about: refund }, Answers.KnownRefund);
      return answer && (yield* refundStandingOf(refund.amount, answer));
    },
  );

  return {
    name: title,
    account: accountNamed(
      keys[about.account] ?? "",
      testKeys !== undefined && (keys[testKeys.secret] ?? "").startsWith(testKeys.begins),
    ),
    least: (currency) => least?.[currency] ?? 1,
    renewals: renewals
      ? {
          kind: "automatic",
          most: (currency) => renewals.most?.[currency] ?? null,
          savesForNothing: renewals.savesForNothing,
          takesHours: () => renewals.takesHours,
        }
      : { kind: "by_link" },
    refunds,

    open: Effect.fn("SiteProvider.open")(function* (checkout) {
      const answer = yield* ask({ ask: "open", about: written(checkout) }, Answers.Opened);
      if ("url" in answer)
        return {
          entrance: { kind: answer.inFrame ? "frame" : "redirect", url: answer.url },
          reference: answer.reference ?? null,
        };
      const known = yield* look(checkout);
      if (known && known.state !== "failed")
        return yield* unclear(`It has this payment already. ${answer.refused}`);
      return yield* refused(answer.refused);
    }),
    look,
    close: Effect.fn("SiteProvider.close")(function* (
      checkout: Checkout,
    ): Effect.fn.Return<Standing, ProviderUnclear> {
      // Many companies can't close a page, or not any more. Only the look says how it stands.
      yield* Effect.ignore(
        ask({ ask: "close", about: written(checkout) }, Answers.RefusalOrNothing),
      );
      const standing = yield* look(checkout);
      if (!standing) return { state: "failed", reason: reasonOf("nobody_paid", null) };
      return standing.state === "open"
        ? { state: "abandoned", lateUntil: new Date(checkout.expiresAt.getTime() + lateMillis) }
        : standing;
    }),

    charge: Effect.fn("SiteProvider.charge")(function* (charge) {
      const answer = yield* ask({ ask: "charge", about: charge }, Answers.AskedCharge);
      if (!("refused" in answer)) return yield* chargeStandingOf(charge, answer);
      return (yield* lookCharge(charge)) ?? (yield* refused(answer.refused));
    }),
    lookCharge,
    forget: (method) => ask({ ask: "forget", about: method }, Answers.Nothing),

    refund: Effect.fn("SiteProvider.refund")(function* (refund) {
      const earlier = yield* lookRefund(refund);
      if (earlier) return earlier;
      const answer = yield* ask({ ask: "refund", about: refund }, Answers.AskedRefund);
      if (!("refused" in answer)) return yield* refundStandingOf(refund.amount, answer);
      return (yield* lookRefund(refund)) ?? (yield* refused(answer.refused));
    }),
    lookRefund,
    takenBack: (payment) =>
      Effect.map(ask({ ask: "takenBack", about: payment }, Answers.WentBack), (all) => all ?? []),
    history: about.history
      ? Effect.fn("SiteProvider.history")(function* (since) {
          const { paid, takenBack } = yield* ask(
            { ask: "history", about: wireDate(since) },
            Answers.Lately,
          );
          return {
            paid: paid.map(({ reference = null, email = null, ...one }) => ({
              ...one,
              reference,
              email,
            })),
            takenBack,
          };
        })
      : null,

    readNotice: Effect.fn("SiteProvider.readNotice")(function* ({ headers, body }) {
      if (!notices) return yield* new NoticeForged({ message: `${title} sends no notices.` });
      const answer = yield* ask(
        { ask: "readNotice", about: { headers: [...headers], body } },
        Answers.Noticed,
      );
      if (answer && "forged" in answer)
        return yield* new NoticeForged({ message: `${title} did not send this.` });
      return answer;
    }),
    // Only the author's code in the site can tell who sent one, and anybody can send some.
    asksToReadNotices: true,
    thanks: notices?.thanks ?? "",
    check: checkKeys,
  };
}
