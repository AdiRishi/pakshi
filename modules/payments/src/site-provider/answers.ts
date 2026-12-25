import type {
  ChargeAnswer,
  CheckoutAnswer,
  HistoryAnswer,
  NoticeAnswer,
  OpenAnswer,
  RefundAnswer,
  Refused,
  TakenBack,
} from "@repo/definition";
import * as Schema from "effect/Schema";

// The author's functions run in the site, so what they return arrives as JSON.

type AnswerOf<A> = Schema.Codec<A, unknown>;

const mayLack = <S extends Schema.Constraint>(schema: S) => Schema.optional(Schema.NullOr(schema));
/** JSON writes a date as text, and one that is wrong as `null`. */
const Time = Schema.DateFromString;
const Amount = Schema.Struct({
  minor: Schema.Int,
  currency: Schema.String.check(
    Schema.isPattern(/^[A-Z]{3}$/u, { message: 'Write a currency as in "GBP"' }),
  ),
});
const Method = Schema.Struct({ reference: Schema.String, label: Schema.String });

const Processing = Schema.Struct({ state: Schema.Literal("processing") });
const Paid = Schema.Struct({
  state: Schema.Literal("paid"),
  amount: Amount,
  at: Time,
  reference: Schema.NonEmptyString,
  method: mayLack(Method),
});
const Failed = Schema.Struct({
  state: Schema.Literal("failed"),
  because: mayLack(Schema.String),
});

const Refusal: AnswerOf<Refused> = Schema.Struct({ refused: Schema.String });
export const Nothing = Schema.Null;
export const RefusalOrNothing = Schema.NullOr(Refusal);

export const Opened: AnswerOf<OpenAnswer | Refused> = Schema.Union([
  Schema.Struct({
    url: Schema.String.check(Schema.isStartingWith("https://")),
    inFrame: Schema.optionalKey(Schema.Boolean),
    reference: mayLack(Schema.String),
  }),
  Refusal,
]);

const OfCheckout = Schema.Union([
  Schema.Struct({ state: Schema.Literal("open") }),
  Processing,
  Paid,
  Failed,
]) satisfies AnswerOf<CheckoutAnswer>;
export const KnownCheckout = Schema.NullOr(OfCheckout);

const OfCharge = Schema.Union([
  Processing,
  Paid,
  Failed,
  Schema.Struct({ state: Schema.Literal("needs_buyer") }),
  Schema.Struct({ state: Schema.Literal("revoked"), because: mayLack(Schema.String) }),
]) satisfies AnswerOf<ChargeAnswer>;
export const KnownCharge = Schema.NullOr(OfCharge);
export const AskedCharge = Schema.Union([OfCharge, Refusal]);

const OfRefund = Schema.Union([
  Processing,
  Schema.Struct({ state: Schema.Literal("done"), amount: Amount, at: Time }),
  Failed,
]) satisfies AnswerOf<RefundAnswer>;
export const KnownRefund = Schema.NullOr(OfRefund);
export const AskedRefund = Schema.Union([OfRefund, Refusal]);

export const WentBack: AnswerOf<readonly TakenBack[] | null> = Schema.NullOr(
  Schema.Array(
    Schema.Struct({
      id: Schema.NonEmptyString,
      amount: Amount,
      why: Schema.Literals(["refund", "dispute"]),
      at: Time,
      decided: Schema.NullOr(Schema.Literals(["won", "lost"])),
    }),
  ),
);

export const Lately: AnswerOf<HistoryAnswer> = Schema.Struct({
  paid: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      reference: mayLack(Schema.String),
      amount: Amount,
      email: mayLack(Schema.String),
    }),
  ),
  takenBack: Schema.Array(Schema.String),
});

export const Noticed: AnswerOf<NoticeAnswer | null> = Schema.NullOr(
  Schema.Union([
    Schema.Struct({ id: Schema.String }),
    Schema.Struct({ reference: Schema.String }),
    Schema.Struct({ forged: Schema.Literal(true) }),
  ]),
);
