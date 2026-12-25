import * as Schema from "effect/Schema";

import type { WireMoney as Money } from "./wire.ts";

/** An amount in the currency's smallest unit, as it crosses between the two Workers. */
export const WireMoney: Schema.Codec<Money> = Schema.Struct({
  $money: Schema.Tuple([Schema.Int, Schema.NonEmptyString]),
});
