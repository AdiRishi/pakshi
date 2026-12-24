import access from "@pakshi/access-runtime";
import { Purchases, type Purchase } from "@pakshi/access-service";
import { Customers } from "@pakshi/customer-service";
import customers from "@pakshi/customers-runtime";
import { defineModule, operation, type Json } from "@pakshi/runtime";
import { Passes, type PassPeriod } from "@pakshi/subscription-service";
import { auth, openModules } from "@repo/module-fixture";
import type { ActionResult, RowPage } from "@repo/studio-contract/site";
import type { Pass } from "@repo/subscriptions-contract";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import subscriptions from "../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      LIMITER: RateLimit;
    }
  }
}

const Period = Schema.Struct({
  checkoutId: Schema.String,
  checkoutOpenedAt: Schema.Number,
  customerId: Schema.String,
  plan: Schema.String,
  resources: Schema.Array(Schema.String),
  agreementId: Schema.optionalKey(Schema.String),
  startsAt: Schema.Number,
  endsAt: Schema.Number,
});
const Bought = Schema.Struct({
  checkoutId: Schema.String,
  customerId: Schema.String,
  resources: Schema.NonEmptyArray(Schema.String),
});
const Renewal = Schema.Struct({
  agreementId: Schema.String,
  customerId: Schema.String,
  plan: Schema.String,
});

/** Another module that sells passes and recordings, as Payments does. */
const boxOffice = defineModule({
  name: "box-office",
  options: Schema.Struct({}),
  needs: [Customers, Purchases, Passes],
  make: Effect.fnUntraced(function* () {
    const { resolve } = yield* Customers;
    const purchases = yield* Purchases;
    const passes = yield* Passes;
    const resources = ["harbour-loop", "headland"];
    passes.sells([{ plan: "library", title: "The whole library", resources }]);
    return {
      site: {
        customer: operation(Schema.String, Schema.String, resolve),
        buy: operation(Bought, Schema.Null, (item) => Effect.as(purchases.fulfil(item), null)),
        return: operation(Bought, Schema.Null, (item) => Effect.as(purchases.refund(item), null)),
        fulfil: operation(Period, Schema.Null, (item) => Effect.as(passes.fulfil(item), null)),
        refund: operation(Period, Schema.Null, (item) => Effect.as(passes.refund(item), null)),
        renewalStart: operation(Renewal, Schema.NullOr(Schema.Number), passes.renewalStart),
      },
    };
  }),
});

const bindings = { db: env.DB, files: env.FILES, limiter: env.LIMITER };

/** Opens a release of a site that sells passes, as its visitors and Payments see it. */
export const open = Effect.gen(function* () {
  const modules = [auth, customers, access, subscriptions, boxOffice];
  const { call, staff } = yield* openModules(bindings, { modules });
  const sell = <Result>(operation: string, input: PassPeriod | Purchase) =>
    call<Result>("box-office", operation, "guest:desk", JSON.parse(JSON.stringify(input)));
  const list = (userId: string) => call<Pass[]>("subscriptions", "list", "user:" + userId, null);
  const resources = Effect.fnUntraced(function* (userId: string, requested: string[] | null) {
    return new Set(yield* call<string[]>("access", "resources", "user:" + userId, requested));
  });
  return {
    customer: (userId: string) => call<string>("box-office", "customer", "guest:desk", userId),
    subscriptions: {
      fulfil: (period: PassPeriod) => sell<null>("fulfil", period),
      refund: (period: PassPeriod) => sell<null>("refund", period),
      renewalStart: ({ agreementId, customerId, plan }: typeof Renewal.Type) =>
        call<number | null>("box-office", "renewalStart", "guest:desk", {
          agreementId,
          customerId,
          plan,
        }),
      list,
      /** The listener's own pass. */
      get: (agreementId: string) =>
        Effect.map(
          list("listener"),
          (passes) => passes.find((pass) => pass.agreementId === agreementId) ?? null,
        ),
      cancelAtPeriodEnd: (agreementId: string, userId: string | null = "listener") =>
        call<boolean>(
          "subscriptions",
          "cancelAtPeriodEnd",
          userId === null ? "guest:harbour" : "user:" + userId,
          agreementId,
        ),
    },
    purchases: {
      fulfil: (purchase: Purchase) => sell<null>("buy", purchase),
      refund: (purchase: Purchase) => sell<null>("return", purchase),
    },
    staff: {
      passes: (person: string) =>
        Effect.map(
          staff<RowPage>("subscriptions", "passes.list", {
            where: { person: { contains: person } },
          }),
          ({ items }) => items,
        ),
      give: (key: string, input: Json) =>
        staff<ActionResult>("subscriptions", "passes.run.give", { key, input }),
      end: (id: string) =>
        staff<ActionResult>("subscriptions", "passes.run.end", { id, key: "end", input: {} }),
    },
    read: {
      resources: (userId: string) => resources(userId, null),
      has: (userId: string, resource: string) =>
        Effect.map(resources(userId, [resource]), (found) => found.has(resource)),
    },
  };
});
