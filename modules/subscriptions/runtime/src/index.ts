import { Memberships } from "@pakshi/access-service";
import { Customers } from "@pakshi/customer-service";
import { Caller, Database, defineModule, operation } from "@pakshi/runtime";
import { Passes } from "@pakshi/subscription-service";
import { Pass } from "@repo/subscriptions-contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { openPasses, openVisitorPasses } from "./passes.js";
import { migrations } from "./tables.js";

export default defineModule({
  name: "subscriptions",
  options: Schema.Struct({}),
  needs: [Customers, Memberships],
  provides: [Passes],
  migrations,
  layer: () =>
    Layer.effect(
      Passes,
      Effect.gen(function* () {
        return openPasses(yield* Database, yield* Memberships);
      }),
    ),
  make: Effect.fnUntraced(function* () {
    const customers = yield* Customers;
    const { list, cancelAtPeriodEnd } = openVisitorPasses(yield* Database);
    /** Looks the customer up without creating one, so a visitor who bought nothing has no record. */
    const customer = Effect.gen(function* () {
      const user = yield* (yield* Caller).user;
      return user && (yield* customers.lookup(user.id));
    });

    return {
      site: {
        list: operation(
          Schema.Null,
          Schema.Array(Pass),
          Effect.fnUntraced(function* () {
            const customerId = yield* customer;
            return customerId ? yield* list(customerId) : [];
          }),
        ),
        cancelAtPeriodEnd: operation(
          Schema.String,
          Schema.Boolean,
          Effect.fnUntraced(function* (agreementId) {
            const customerId = yield* customer;
            return customerId !== null && (yield* cancelAtPeriodEnd(customerId, agreementId));
          }),
        ),
      },
    };
  }),
});
