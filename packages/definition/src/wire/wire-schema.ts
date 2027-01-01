import * as Schema from "effect/Schema";

import { parseInstant } from "../time.ts";
import type { HiddenMoney, Transcript, WireMoney as Money, WireText as Text } from "./wire.ts";

/** An amount in the currency's smallest unit, as it crosses between the two Workers. */
export const WireMoney: Schema.Codec<Money> = Schema.Struct({
  $money: Schema.Tuple([Schema.Int, Schema.NonEmptyString]),
});

/**
 * An amount in an answer to staff. The Runtime hides it from whoever lacks "payments.read", in every
 * answer, so an operation that they can ask for has this type in its output.
 */
export const StaffMoney: Schema.Codec<Money | HiddenMoney> = Schema.Union([
  WireMoney,
  Schema.Struct({ $money: Schema.Null }),
]);

export const WireDate = Schema.Struct({
  $date: Schema.String.check(Schema.makeFilter((text) => parseInstant(text) !== undefined)),
});

export const WireImage = Schema.Struct({
  $image: Schema.Struct({
    id: Schema.String,
    url: Schema.String,
    alt: Schema.String,
    width: Schema.Finite,
    height: Schema.Finite,
    focus: Schema.Struct({ x: Schema.Finite, y: Schema.Finite }),
  }),
});

export const WireText: Schema.Codec<Text> = Schema.Struct({
  $text: Schema.Struct({ document: Schema.Json, plain: Schema.String }),
});

/** Each line starts and ends this many seconds into the recording. */
export const TranscriptLines = Schema.Array(
  Schema.Struct({ at: Schema.Finite, end: Schema.Finite, text: Schema.String }),
) satisfies Schema.Codec<Transcript["lines"]>;
