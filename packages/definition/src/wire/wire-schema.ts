import * as Schema from "effect/Schema";

import type { WireMoney as Money } from "./wire.ts";

/** An amount in the currency's smallest unit, as it crosses between the two Workers. */
export const WireMoney: Schema.Codec<Money> = Schema.Struct({
  $money: Schema.Tuple([Schema.Int, Schema.NonEmptyString]),
});

export const WireDate = Schema.Struct({ $date: Schema.String });

export const WireImage = Schema.Struct({
  $image: Schema.Struct({
    id: Schema.String,
    url: Schema.String,
    alt: Schema.String,
    width: Schema.Finite,
    height: Schema.Finite,
  }),
});

export const WireText = Schema.Struct({
  $text: Schema.Struct({ document: Schema.Json, plain: Schema.String }),
});
