import { Memberships, Purchases, type Purchase } from "@pakshi/access-service";
import { Customers } from "@pakshi/customer-service";
import customers from "@pakshi/customers-runtime";
import { Database, defineModule, operation, type Json } from "@pakshi/runtime";
import type { ProblemReport } from "@repo/access-contract";
import { auth, openModules } from "@repo/module-fixture";
import type { ActionResult, RowPage, Title } from "@repo/studio-contract/site";
import { env } from "cloudflare:workers";
import { sql } from "drizzle-orm";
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

const Pass = Schema.Struct({
  checkoutId: Schema.String,
  agreementId: Schema.String,
  customerId: Schema.String,
  /** Whether the till's own change went through. */
  happened: Schema.Boolean,
  /** The period, which is all of time unless a test says otherwise. */
  startsAt: Schema.optionalKey(Schema.Number),
  endsAt: Schema.optionalKey(Schema.Number),
  closedAt: Schema.optionalKey(Schema.Number),
});
const always = { startsAt: 0, endsAt: Number.MAX_SAFE_INTEGER };

/** Another module that sells access, as Payments and Subscriptions do. */
const till = defineModule({
  name: "till",
  options: Schema.Struct({}),
  needs: [Customers, Purchases, Memberships],
  make: Effect.fnUntraced(function* () {
    const customer = yield* Customers;
    const { fulfil, refund, names } = yield* Purchases;
    names(Effect.succeed([{ resource: "harbour-loop", title: "Harbour Loop" }]));
    const { batch } = yield* Database;
    const passes = yield* Memberships;
    const condition = (happened: boolean) => (happened ? sql`1 = 0 OR 1 = 1` : sql`1 = 0`);
    return {
      site: {
        customer: operation(Schema.String, Schema.String, customer.resolve),
        fulfil: operation(Sale, Schema.Null, (sale) => Effect.as(fulfil(sale), null)),
        refund: operation(Sale, Schema.Null, (sale) => Effect.as(refund(sale), null)),
        openPass: operation(Pass, Schema.Null, ({ happened, ...pass }) => {
          const period = { ...always, ...pass };
          const statement = passes.grant(period, ["harbour-loop"], condition(happened));
          return Effect.as(batch([statement]), null);
        }),
        closePass: operation(Pass, Schema.Null, ({ happened, closedAt = 1, ...pass }) => {
          const period = { ...always, ...pass };
          return Effect.as(
            batch([passes.end(period, { at: closedAt }, condition(happened))]),
            null,
          );
        }),
      },
    };
  }),
});

const bindings = { db: env.DB, files: env.FILES, limiter: env.LIMITER };

export const open = Effect.gen(function* () {
  const modules = [auth, customers, access, till];
  const { call, runSchedule, staff } = yield* openModules(bindings, { modules });
  const list = (page: string, query: Json) =>
    Effect.map(staff<RowPage>("access", `${page}.list`, query), ({ items }) => items);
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
    passes: {
      open: (pass: typeof Pass.Type) => call<null>("till", "openPass", "guest:till", pass),
      close: (pass: typeof Pass.Type, closedAt = 1) =>
        call<null>("till", "closePass", "guest:till", { ...pass, closedAt }),
    },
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
    staff: {
      /** Who can open what, for the people whose address contains this. */
      people: (person: string) => list("people", { where: { person: { contains: person } } }),
      give: (key: string, input: Json) =>
        staff<ActionResult>("access", "people.run.give", { key, input }),
      end: (id: string) =>
        staff<ActionResult>("access", "people.run.end", { id, key: "end", input: {} }),
      reports: () => list("reports", {}),
      findReports: (reference: string) =>
        list("reports", { where: { reference: { contains: reference } } }),
      dismiss: (id: string) => staff("access", "reports.delete", { id }),
      /** What staff can choose from when they give access. */
      choices: (search: string) =>
        staff<readonly Title[]>("access", "people.titles", { collection: "resources", search }),
    },
  };
});
