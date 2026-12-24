import { connectAccounts, PaymentProvider } from "@pakshi/payment-service";
import { defineModule, Secrets } from "@pakshi/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { stripeProvider } from "./provider.js";

const matching = (pattern: RegExp) => Schema.String.check(Schema.isPattern(pattern));

export default defineModule({
  name: "stripe",
  options: Schema.Struct({
    currencies: Schema.NonEmptyArray(matching(/^[A-Z]{3}$/u)),
    presentations: Schema.NonEmptyArray(Schema.Literals(["hosted", "embedded"])),
    refunds: Schema.Boolean,
  }),
  runtimeOnlySettings: true,
  provides: [PaymentProvider("stripe")],
  layer: ({ currencies, presentations, refunds }) =>
    Layer.effect(
      PaymentProvider("stripe"),
      Effect.gen(function* () {
        const secrets = yield* Secrets;
        return {
          connect: connectAccounts(
            secrets,
            Effect.fnUntraced(function* (get) {
              const settings = {
                merchant: yield* get(
                  "MERCHANT",
                  matching(/^acct_\w+$/u),
                  'the Stripe account ID, which starts with "acct_"',
                ),
                secretKey: yield* get(
                  "SECRET_KEY",
                  matching(/^(?:sk|rk)_test_\w+$/u),
                  'a secret or restricted test key, which starts with "sk_test_" or "rk_test_"',
                ),
                webhookSecret: yield* get(
                  "WEBHOOK_SECRET",
                  matching(/^whsec_\w+$/u),
                  'the signing secret of the webhook endpoint, which starts with "whsec_"',
                ),
                capabilities: currencies.flatMap((currency) =>
                  presentations.map((presentation) => ({ currency, presentation })),
                ),
                enableRefunds: refunds,
              };
              if (!presentations.includes("embedded")) return stripeProvider(settings);
              const publishableKey = yield* get(
                "PUBLISHABLE_KEY",
                matching(/^pk_test_\w+$/u),
                'a publishable test key, which starts with "pk_test_"',
              );
              return stripeProvider({ ...settings, publishableKey });
            }),
          ),
        };
      }),
    ),
  make: () => Effect.succeed({}),
});
