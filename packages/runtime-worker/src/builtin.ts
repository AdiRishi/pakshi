import type { CommerceOptions } from "@pakshi/commerce-runtime";
/**
 * TEMPORARY. Presents auth and commerce as modules, so the site's
 * connection and the release loader have one path. Each port deletes its function here
 * and its settings from @repo/module-plan's builtin.ts. Build nothing new on this file.
 */
import { makeCustomers } from "@pakshi/customers-runtime";
import { withdrawPaidEvent, type CheckoutPaid, type EnqueuePaid } from "@pakshi/payments-runtime";
import {
  Caller,
  Database,
  defineModule,
  Invocation,
  Site,
  Users,
  type Operation,
  type RuntimeModule,
} from "@pakshi/runtime";
import { DiscountProposal, type DiscountInput } from "@repo/commerce-contract";
import { expireReports, initializeReports } from "@repo/diagnostics";
import type { BuiltinConfig } from "@repo/module-plan";
import type { Shop } from "@repo/payments-contract/api";
import type { ModuleEntry } from "@repo/runtime-context";
import { sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { siteAuth, type AuthBindings } from "./auth.ts";
import { store, visitShop, type ShopBindings } from "./shop.ts";

export interface BuiltinBindings extends AuthBindings, ShopBindings {
  readonly DB: D1Database;
  readonly SITE_ORIGIN?: string;
  readonly MODE?: string;
  readonly STAFF_PROJECT?: string;
  readonly STAFF_ORIGIN?: string;
}

const readJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));
const none = Schema.Struct({});

/** Results are plain data that the feature has already checked. */
function unported<Input, Result>(
  input: Schema.Decoder<Input>,
  run: (input: Input) => Effect.Effect<Result, Error, Caller | Invocation>,
): Operation {
  const decode = Schema.decodeUnknownEffect(input);
  return {
    run: (value) =>
      Effect.map(Effect.flatMap(decode(value), run), (result) =>
        readJson(JSON.stringify(result ?? null)),
      ),
  };
}

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (error) => (error instanceof Error ? error : new Error(String(error))),
  });

function authModule(env: BuiltinBindings, config: BuiltinConfig) {
  return defineModule({
    name: "auth",
    options: none,
    provides: [Users],
    layer: () =>
      Layer.succeed(Users, {
        current: (cookie) =>
          Effect.promise(
            async () => (await siteAuth(env, config)?.auth.currentUser(cookie)) ?? null,
          ),
      }),
    make: () =>
      Effect.succeed({
        site: {
          currentUser: unported(Schema.Null, () => Effect.flatMap(Caller, ({ user }) => user)),
        },
        http: (request) =>
          attempt(
            async () =>
              (await siteAuth(env, config)?.auth.handle(request)) ??
              new Response(null, { status: 404 }),
          ),
        prepare: () =>
          Effect.succeed(
            attempt(async () => {
              const signIn = siteAuth(env, config);
              await signIn?.auth.initialize();
              await signIn?.mailbox?.initialize();
            }),
          ),
      }),
  });
}

const decodeProposal = Schema.decodeUnknownEffect(DiscountProposal, { onExcessProperty: "error" });

type Discounts = NonNullable<CommerceOptions["discounts"]>;

/** Asks the site's code for the discounts it declares. */
const siteDiscounts = Effect.fnUntraced(function* (
  site: Site["Service"],
  variants: readonly string[],
) {
  const invocation = yield* Invocation;
  const hooks: Record<string, Discounts[string]> = {};
  for (const variant of variants)
    hooks[variant] = ({ variantId, quantity, ...rest }: DiscountInput) =>
      Effect.runPromise(
        site
          .call(`hook:discount.${variant}`, { variantId, quantity, ...rest })
          .pipe(Effect.flatMap(decodeProposal), Effect.provideService(Invocation, invocation)),
      );
  return hooks;
});

/** Saves the site's `checkout.paid` job, naming the account that owns the purchase. */
export const announcePaid = (env: BuiltinBindings) =>
  Effect.fnUntraced(function* ({
    checkoutId,
    items,
    recipientId: customer,
    resources,
  }: CheckoutPaid) {
    const { db, batch } = yield* Database;
    const recipientId = customer && (yield* makeCustomers(env.DB).userId(customer));
    const jobs = yield* (yield* Site).event(
      "event:checkout.paid",
      {
        id: checkoutId,
        items: items.map((item) => ({ ...item })),
        recipientId,
        resources: [...resources],
      },
      checkoutId,
    );
    yield* batch([db.run(sql`${sql.raw(withdrawPaidEvent)}${checkoutId}`), ...jobs]);
  });

/** Supplied by the release loader, because only the live release knows the site's handlers. */
type Announce = (after: Invocation["Service"]["after"]) => EnqueuePaid;

const shopOperations = {
  payments: ["start", "status", "recover", "cancel", "prepare", "confirm"],
  commerce: ["catalogue", "cart", "claimCart", "saveCart"],
  orders: ["order", "byCheckout"],
  access: ["resources", "reportProblem"],
  subscriptions: ["subscriptions", "stopRenewals"],
} as const satisfies Record<string, readonly (keyof Shop)[]>;
type ShopModule = keyof typeof shopOperations;

function shopModule(
  name: ShopModule,
  env: BuiltinBindings,
  config: BuiltinConfig,
  announce: Announce,
  variants: readonly string[],
) {
  return defineModule({
    name,
    options: none,
    make: Effect.fnUntraced(function* () {
      const site = yield* Site;
      const visit = (operation: keyof Shop) =>
        unported(
          Schema.Json,
          Effect.fnUntraced(function* (input) {
            const caller = yield* Caller;
            const invocation = yield* Invocation;
            const user = operation === "catalogue" ? null : yield* caller.user;
            const guestId = !user || operation === "claimCart" ? yield* caller.guest : null;
            const discounts = operation === "prepare" ? yield* siteDiscounts(site, variants) : {};
            const services = {
              discounts,
              defer: invocation.after,
              announce: announce(invocation.after),
            };
            // SAFETY: `visitShop` decodes the input with the operation's own schema.
            const checked = input as Shop[keyof Shop]["input"];
            return yield* attempt(() =>
              visitShop(env, config, services, operation, checked, {
                user,
                guestId,
              }),
            );
          }),
        );
      return {
        site: Object.fromEntries(
          shopOperations[name].map((operation) => [operation, visit(operation)]),
        ),
        ...(name === "payments" && {
          prepare: () =>
            Effect.succeed(
              Effect.gen(function* () {
                const shop = store(env, config, { defer: () => {}, announce: () => Effect.void });
                if (shop) yield* shop.initialize;
                if (config.access) yield* initializeReports(env.DB);
              }),
            ),
        }),
      };
    }),
  });
}

export function builtinModules(
  env: BuiltinBindings,
  config: BuiltinConfig,
  announce: Announce,
  handlers: readonly string[],
): ModuleEntry[] {
  const variants = handlers.flatMap((handler) =>
    handler.startsWith("hook:discount.") ? [handler.slice("hook:discount.".length)] : [],
  );
  const modules: RuntimeModule[] = [];
  if (config.auth) modules.push(authModule(env, config));
  for (const name of ["payments", "commerce", "orders", "access", "subscriptions"] as const)
    if (config[name]) modules.push(shopModule(name, env, config, announce, variants));
  return modules.map((module) => ({ module, options: {} }));
}

/** The unported features still keep their own work queues, which cron empties. */
export async function drainBuiltins(
  env: BuiltinBindings,
  config: BuiltinConfig,
  shop: ReturnType<typeof store>,
) {
  await Promise.all([
    shop && Effect.runPromise(shop.drain),
    config.access && Effect.runPromise(expireReports(env.DB)),
  ]);
}
