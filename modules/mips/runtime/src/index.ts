import { connectAccounts, PaymentProvider } from "@pakshi/payment-service";
import { defineModule, Secrets } from "@pakshi/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { mipsProvider } from "./provider.js";

const Origin = Schema.String.check(Schema.isPattern(/^https:\/\/(?:[a-z0-9-]+\.)+mips\.mu$/u));

export default defineModule({
  name: "mips",
  options: Schema.Struct({
    currencies: Schema.NonEmptyArray(Schema.Literals(["EUR", "MUR", "ZAR", "GBP", "USD"])),
    orderAmountUnit: Schema.Literals(["major", "minor"]),
    useOrderLink: Schema.Boolean,
  }),
  runtimeOnlySettings: true,
  provides: [PaymentProvider("mips")],
  layer: (options) =>
    Layer.effect(
      PaymentProvider("mips"),
      Effect.gen(function* () {
        const secrets = yield* Secrets;
        return {
          connect: connectAccounts(
            secrets,
            Effect.fnUntraced(function* (get) {
              const value = (name: string, expects: string) =>
                get(name, Schema.NonEmptyString, expects);
              return mipsProvider({
                ...options,
                apiOrigin: yield* get(
                  "API_ORIGIN",
                  Origin,
                  "the sandbox's HTTPS API origin at mips.mu",
                ),
                paymentOrigin: yield* get(
                  "PAYMENT_ORIGIN",
                  Origin,
                  "the sandbox's HTTPS payment origin at mips.mu",
                ),
                merchant: yield* value("MERCHANT", "the merchant's ID"),
                entityId: yield* value("ENTITY_ID", "the merchant's entity ID"),
                operatorId: yield* value("OPERATOR_ID", "the operator's ID"),
                operatorPassword: yield* value("OPERATOR_PASSWORD", "the operator's password"),
                username: yield* value("USERNAME", "the user name for the API"),
                password: yield* value("PASSWORD", "the password for the API"),
                salt: yield* value("SALT", "the salt that mIPS issued"),
                cipherKey: yield* value("CIPHER_KEY", "the cipher key that mIPS issued"),
              });
            }),
          ),
        };
      }),
    ),
  make: () => Effect.succeed({}),
});
