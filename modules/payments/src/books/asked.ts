import * as Schema from "effect/Schema";

import { mandateMethods, type Charge, type Checkout } from "../provider/index.ts";
import { Amount, Method } from "../provider/values.ts";
import { periods } from "../rules/periods.ts";

const AskedBuyer = Schema.Struct({
  email: Schema.NullOr(Schema.String),
  name: Schema.NullOr(Schema.String),
});
const AskedCheckout = Schema.Struct({
  id: Schema.String,
  amount: Amount,
  lines: Schema.Array(Schema.Struct({ title: Schema.String, amount: Amount })),
  buyer: AskedBuyer,
  returnUrl: Schema.String,
  expiresAt: Schema.toCodecJson(Schema.Date),
  quotedAt: Schema.optionalKey(Schema.Int),
  mandateMethod: Schema.optionalKey(Schema.Literals(mandateMethods)),
  language: Schema.String,
  agreement: Schema.NullOr(
    Schema.Struct({
      every: Schema.Literals(periods),
      amount: Amount,
      most: Amount,
      description: Schema.String,
    }),
  ),
  reference: Schema.NullOr(Schema.String),
}) satisfies Schema.Codec<Checkout, unknown>;
const AskedCharge = Schema.Struct({
  id: Schema.String,
  amount: Amount,
  description: Schema.String,
  method: Method,
  buyer: AskedBuyer,
}) satisfies Schema.Codec<Charge, unknown>;
/** What was asked of a provider, kept as it was, so that asking again is the same question. */
export const Asked = Schema.Union([AskedCheckout, AskedCharge]);
