import type {
  BookingAnswer,
  CourierNotice,
  CourierOffer,
  ParcelStanding,
  Refused,
} from "@repo/definition/wire";
import * as Schema from "effect/Schema";

// The author's functions run in the site, so what they return arrives as JSON.

type AnswerOf<A> = Schema.Codec<A, unknown>;

const mayLack = <S extends Schema.Constraint>(schema: S) => Schema.optional(Schema.NullOr(schema));
const Refusal: AnswerOf<Refused> = Schema.Struct({ refused: Schema.String });

const Offer: AnswerOf<CourierOffer> = Schema.Struct({
  id: Schema.NonEmptyString,
  service: Schema.NonEmptyString,
  price: Schema.Struct({
    minorUnits: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    currency: Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u)),
  }),
  days: mayLack(Schema.Finite),
});
export const Offered = Schema.Union([Schema.Array(Offer), Refusal]);

const Https = Schema.String.check(
  Schema.makeFilter(
    (url) => URL.parse(url)?.protocol === "https:" || 'Write the whole address, with "https://"',
  ),
);
const OfBooking = Schema.Union([
  Schema.Struct({ state: Schema.Literal("processing"), reference: mayLack(Schema.String) }),
  Schema.Struct({
    state: Schema.Literal("booked"),
    reference: Schema.NonEmptyString,
    tracking: mayLack(Schema.String),
    trackingUrl: mayLack(Schema.String),
    label: Https,
  }),
  Schema.Struct({ state: Schema.Literal("failed"), because: mayLack(Schema.String) }),
]) satisfies AnswerOf<BookingAnswer>;
export const Booked = Schema.Union([OfBooking, Refusal]);
export const Known = Schema.NullOr(OfBooking);
/** JSON writes a date as text, and one that is wrong as `null`. */
export const Standing: AnswerOf<ParcelStanding | null> = Schema.NullOr(
  Schema.Struct({
    state: Schema.Literals(["waiting", "sent", "refused", "delivered", "back", "lost"]),
    at: Schema.DateFromString,
  }),
);
export const Noticed: AnswerOf<CourierNotice | null> = Schema.NullOr(
  Schema.Union([
    Schema.Struct({ reference: Schema.NonEmptyString }),
    Schema.Struct({ tracking: Schema.NonEmptyString }),
  ]),
);
export const Cancelled = Schema.NullOr(Schema.Union([Refusal, Schema.Literal("processing")]));
