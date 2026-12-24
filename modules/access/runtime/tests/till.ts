import { Purchases, type Purchase } from "@pakshi/access-service";
import { Customers } from "@pakshi/customer-service";
import customers from "@pakshi/customers-runtime";
import { defineModule, operation, type Json } from "@pakshi/runtime";
import type { ProblemReport } from "@repo/access-contract";
import { auth, openModules } from "@repo/module-fixture";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import access from "../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      LIMITER: RateLimit;
    }
  }
}

const Sale = Schema.Struct({
  checkoutId: Schema.String,
  customerId: Schema.String,
  resources: Schema.NonEmptyArray(Schema.String),
});

/** Another module that sells access, as Payments does. */
const till = defineModule({
  name: "till",
  options: Schema.Struct({}),
  needs: [Customers, Purchases],
  make: Effect.fnUntraced(function* () {
    const customer = yield* Customers;
    const { fulfil, refund } = yield* Purchases;
    return {
      site: {
        customer: operation(Schema.String, Schema.String, customer.resolve),
        fulfil: operation(Sale, Schema.Null, (sale) => Effect.as(fulfil(sale), null)),
        refund: operation(Sale, Schema.Null, (sale) => Effect.as(refund(sale), null)),
      },
    };
  }),
});

export const bindings = { db: env.DB, files: env.FILES, limiter: env.LIMITER };

export const open = Effect.gen(function* () {
  const modules = [auth, customers, access, till];
  const { call, runSchedule } = yield* openModules(bindings, { modules });
  const visitor = (userId: string | null) => (userId === null ? "guest:harbour" : "user:" + userId);
  const resources = Effect.fnUntraced(function* (
    userId: string | null,
    requested: string[] | null = null,
  ) {
    return new Set(yield* call<string[]>("access", "resources", visitor(userId), requested));
  });
  const sell =
    (direction: "fulfil" | "refund") =>
    ({ resources: sold, ...sale }: Purchase) =>
      call<null>("till", direction, "guest:till", { ...sale, resources: [...sold] });
  return {
    customer: (userId: string) => call<string>("till", "customer", "guest:till", userId),
    purchases: { fulfil: sell("fulfil"), refund: sell("refund") },
    read: {
      resources: (userId: string | null) => resources(userId),
      hasMany: (userId: string, requested: string[]) => resources(userId, requested),
      has: (userId: string, resource: string) =>
        Effect.map(resources(userId, [resource]), (found) => found.has(resource)),
    },
    report: (userId: string | null, problem: Json) =>
      call<ProblemReport>("access", "reportProblem", visitor(userId), problem),
    runSchedule,
  };
});
