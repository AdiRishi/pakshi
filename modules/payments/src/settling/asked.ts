import * as Schema from "effect/Schema";

import type { Attempt } from "../books/rows.ts";
import type { Charge, Checkout } from "../provider/index.ts";

/** What was asked of a provider, kept as it was, so that asking again is the same question. */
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
const readCharge = Schema.decodeSync(AskedCharge);
export const chargeOf = ({ asked }: Attempt): Charge => readCharge(asked);
export const checkoutOf = ({ asked, theirs }: Attempt): Checkout => ({
  ...readCheckout(asked),
  reference: theirs,
});
