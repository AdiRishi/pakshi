import { connectAccounts, PaymentProvider } from "@pakshi/payment-service";
import { defineModule, Secrets } from "@pakshi/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { razorpayProvider } from "./provider.js";

const matching = (pattern: RegExp) => Schema.String.check(Schema.isPattern(pattern));

export default defineModule({
  name: "razorpay",
  options: Schema.Struct({
    currencies: Schema.NonEmptyArray(matching(/^[A-Z]{3}$/u)),
    presentations: Schema.NonEmptyArray(Schema.Literals(["hosted", "embedded"])),
    refunds: Schema.Boolean,
  }),
  runtimeOnlySettings: true,
  provides: [PaymentProvider("razorpay")],
  layer: ({ currencies, presentations, refunds }) =>
    Layer.effect(
      PaymentProvider("razorpay"),
      Effect.gen(function* () {
        const secrets = yield* Secrets;
        return {
          connect: connectAccounts(
            secrets,
            Effect.fnUntraced(function* (get) {
              return razorpayProvider({
                merchant: yield* get(
                  "MERCHANT",
                  matching(/^acc_\w+$/u),
                  'the Razorpay account ID, which starts with "acc_"',
                ),
                keyId: yield* get(
                  "KEY_ID",
                  matching(/^rzp_test_\w+$/u),
                  'a test key ID, which starts with "rzp_test_"',
                ),
                keySecret: yield* get(
                  "KEY_SECRET",
                  Schema.NonEmptyString,
                  "the secret of that key",
                ),
                webhookSecret: yield* get(
                  "WEBHOOK_SECRET",
                  Schema.NonEmptyString,
                  "the secret of the webhook",
                ),
                capabilities: currencies.flatMap((currency) =>
                  presentations.map((presentation) => ({ currency, presentation })),
                ),
                enableRefunds: refunds,
              });
            }),
          ),
        };
      }),
    ),
  make: () => Effect.succeed({}),
});
