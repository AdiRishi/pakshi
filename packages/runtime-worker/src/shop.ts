/**
 * TEMPORARY. Presents Customers, Access, Subscriptions, Orders and Commerce as modules, so
 * Payments finds their services. Each port deletes its function here.
 */
import { makeAccess, purchases } from "@pakshi/access-runtime";
import { Purchases } from "@pakshi/access-service";
import { makeCommerce, quoteSource, type CommerceOptions } from "@pakshi/commerce-runtime";
import { Customers } from "@pakshi/customer-service";
import { customers as customerService, makeCustomers } from "@pakshi/customers-runtime";
import { Orders } from "@pakshi/order-service";
import { makeOrders, orders as orderService } from "@pakshi/orders-runtime";
import { Payments, QuoteSource, type Sale } from "@pakshi/payment-service";
import { Caller, defineModule, Invocation, Site, type RuntimeModule } from "@pakshi/runtime";
import { Passes } from "@pakshi/subscription-service";
import { makeSubscriptions, passes } from "@pakshi/subscriptions-runtime";
import type { SiteUser } from "@repo/auth-contract/site";
import { DiscountProposal, Prepare, type DiscountInput } from "@repo/commerce-contract";
import { initializeReports, reportAccess } from "@repo/diagnostics";
import type { BuiltinConfig } from "@repo/module-plan";
import type { Shop } from "@repo/payments-contract/api";
import { openDatabase, type Release } from "@repo/runtime-context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { unported } from "./unported.ts";

export interface ShopBindings {
  readonly DB: D1Database;
  readonly SITE_ORIGIN?: string;
}

type Discounts = NonNullable<CommerceOptions["discounts"]>;

function open(db: D1Database, discounts: Discounts = {}) {
  const customers = makeCustomers(db);
  const access = makeAccess({ db, customers });
  const subscriptions = makeSubscriptions({ db, customers, access: access.memberships });
  const commerce = makeCommerce({ db, database: openDatabase(db), discounts });
  return { customers, access, subscriptions, commerce };
}

function openOrders(db: D1Database, config: BuiltinConfig) {
  const { commerce } = open(db);
  return makeOrders({
    db,
    ...(config.commerce && {
      restoreStock: Effect.fnUntraced(function* ({
        reference: quoteId,
        idempotencyKey,
        lines,
        reason,
      }) {
        const { status } = yield* commerce.restock({ quoteId, idempotencyKey, lines, reason });
        if (status !== "saved") return yield* Effect.fail(status);
      }),
    }),
  });
}

const none = Schema.Struct({});
const denied = { status: "forbidden" } as const;
const strict = { onExcessProperty: "error" } as const;
const name = Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(256));
const identifier = Schema.is(Schema.NonEmptyString.check(Schema.isMaxLength(256)));
const resources = Schema.is(Schema.NullOr(Schema.Array(Schema.NonEmptyString)));
const decodePrepare = Schema.decodeUnknownOption(Prepare, strict);
const decodeProblem = Schema.decodeUnknownOption(
  Schema.Struct({
    resource: name,
    checkoutId: Schema.optionalKey(Schema.String.check(Schema.isUUID(4))),
  }),
  strict,
);
const decodeProposal = Schema.decodeUnknownEffect(DiscountProposal, strict);

interface Shopper {
  readonly user: SiteUser | null;
  readonly guest: string | null;
}

/** Runs an operation for whoever is calling. The feature checks the input itself. */
function visit<Name extends keyof Shop>(
  run: (
    input: Shop[Name]["input"],
    shopper: Shopper,
  ) => Effect.Effect<Shop[Name]["result"], Error, Invocation>,
) {
  return unported(
    Schema.Json,
    Effect.fnUntraced(function* (input) {
      const caller = yield* Caller;
      const user = yield* caller.user;
      // SAFETY: Each operation decodes its input or passes it to a function that does.
      return yield* run(input as Shop[Name]["input"], { user, guest: yield* caller.guest });
    }),
  );
}

function buyerOf({ user, guest }: Shopper) {
  return user ? "user:" + user.id : guest && "guest:" + guest;
}

function customersModule(db: D1Database) {
  const { customers } = open(db);
  return defineModule({
    name: "customers",
    options: none,
    provides: [Customers],
    layer: () => customerService(db),
    make: () => Effect.succeed({ prepare: () => Effect.succeed(customers.initialize()) }),
  });
}

function accessModule(db: D1Database) {
  const { access } = open(db);
  return defineModule({
    name: "access",
    options: none,
    provides: [Purchases],
    layer: () => purchases(access),
    make: () =>
      Effect.succeed({
        prepare: () => Effect.succeed(Effect.andThen(access.initialize(), initializeReports(db))),
        site: {
          resources: visit<"resources">(
            Effect.fnUntraced(function* (requested, { user }) {
              if (!user || !resources(requested)) return [];
              return [
                ...(yield* requested
                  ? access.read.hasMany(user.id, requested)
                  : access.read.resources(user.id)),
              ];
            }),
          ),
          reportProblem: visit<"reportProblem">(
            Effect.fnUntraced(function* (request, { user }) {
              if (!user) return denied;
              const problem = decodeProblem(request);
              if (Option.isNone(problem)) return { status: "invalid" } as const;
              return yield* reportAccess(db, access.read, user.id, problem.value);
            }),
          ),
        },
      }),
  });
}

function subscriptionsModule(db: D1Database) {
  const { customers, subscriptions } = open(db);
  return defineModule({
    name: "subscriptions",
    options: none,
    provides: [Passes],
    layer: () => passes(subscriptions),
    make: () =>
      Effect.succeed({
        prepare: () => Effect.succeed(subscriptions.initialize()),
        site: {
          subscriptions: visit<"subscriptions">(
            Effect.fnUntraced(function* (_input, { user }) {
              if (!user) return [];
              return (yield* subscriptions.list(user.id)).map(
                ({ agreementId, plan, status, renews, startsAt, endsAt, paidThrough }) => ({
                  agreementId,
                  plan,
                  status,
                  renews,
                  startsAt,
                  endsAt,
                  paidThrough,
                }),
              );
            }),
          ),
          stopRenewals: visit<"stopRenewals">(
            Effect.fnUntraced(function* (agreementId, { user }) {
              if (!user || !identifier(agreementId)) return false;
              const pass = yield* subscriptions.get(agreementId);
              if (!pass || pass.customerId !== (yield* customers.lookup(user.id))) return false;
              return yield* subscriptions.cancelAtPeriodEnd(agreementId);
            }),
          ),
        },
      }),
  });
}

function ordersModule(db: D1Database, config: BuiltinConfig) {
  const orders = openOrders(db, config);
  return defineModule({
    name: "orders",
    options: none,
    needs: [Payments],
    provides: [Orders],
    layer: () => orderService(orders),
    make: () =>
      Effect.succeed({
        prepare: () => Effect.succeed(orders.initialize()),
        site: {
          order: visit<"order">((query, shopper) => orders.site.get(query, buyerOf(shopper))),
          byCheckout: visit<"byCheckout">((query, shopper) =>
            orders.site.byCheckout(query, buyerOf(shopper)),
          ),
        },
      }),
  });
}

/** Asks the site's code for the discounts it declares. */
const siteDiscounts = Effect.fnUntraced(function* (
  site: Site["Service"],
  handlers: readonly string[],
) {
  const invocation = yield* Invocation;
  const discounts: Record<string, Discounts[string]> = {};
  const prefix = "hook:discount.";
  for (const handler of handlers)
    if (handler.startsWith(prefix))
      discounts[handler.slice(prefix.length)] = ({ variantId, quantity, ...rest }: DiscountInput) =>
        Effect.runPromise(
          site
            .call(handler, { variantId, quantity, ...rest })
            .pipe(Effect.flatMap(decodeProposal), Effect.provideService(Invocation, invocation)),
        );
  return discounts;
});

function commerceModule(db: D1Database, config: BuiltinConfig, handlers: readonly string[]) {
  const { customers, commerce } = open(db);
  return defineModule({
    name: "commerce",
    options: none,
    needs: [Payments, Orders],
    provides: [QuoteSource("commerce")],
    layer: () => quoteSource(commerce),
    make: Effect.fnUntraced(function* () {
      const site = yield* Site;
      const { cart, claimCart, saveCart, catalogue } = commerce.site;
      return {
        prepare: () => Effect.succeed(commerce.initialize()),
        site: {
          catalogue: visit<"catalogue">((query) => catalogue(query)),
          cart: visit<"cart">((query, shopper) => {
            const buyer = buyerOf(shopper);
            return buyer ? cart({ ...query, buyer }) : Effect.succeed(null);
          }),
          claimCart: visit<"claimCart">((input, { user, guest }) =>
            user && guest
              ? claimCart({ ...input, buyer: "user:" + user.id, guest: "guest:" + guest })
              : Effect.succeed(denied),
          ),
          saveCart: visit<"saveCart">((edit, shopper) => {
            const buyer = buyerOf(shopper);
            return buyer ? saveCart({ ...edit, buyer }) : Effect.succeed(denied);
          }),
          prepare: visit<"prepare">(
            Effect.fnUntraced(function* (request, shopper) {
              const buyer = buyerOf(shopper);
              if (!buyer) return denied;
              const input = decodePrepare(request);
              if (Option.isNone(input)) return { status: "blocked", reason: "invalid" } as const;
              const customerId = shopper.user && (yield* customers.resolve(shopper.user.id));
              const { prepare } = open(db, yield* siteDiscounts(site, handlers)).commerce.site;
              return yield* prepare({
                ...input.value,
                buyer,
                ...(customerId && { customerId }),
                ...(customerId && config.access && { recipientId: customerId }),
              });
            }),
          ),
        },
      };
    }),
  });
}

export function shopModules(
  { DB: db }: ShopBindings,
  config: BuiltinConfig,
  handlers: readonly string[],
) {
  const modules: RuntimeModule[] = [];
  if (config.auth) modules.push(customersModule(db));
  if (config.access) modules.push(accessModule(db));
  if (config.subscriptions) modules.push(subscriptionsModule(db));
  if (config.orders) modules.push(ordersModule(db, config));
  if (config.commerce) modules.push(commerceModule(db, config, handlers));
  return modules;
}

/** Returns goods to stock after a cancellation or a return. */
export const drainOrders = ({ DB }: ShopBindings, config: BuiltinConfig) =>
  config.orders ? openOrders(DB, config).drain() : Effect.void;

/** What the staff router still serves itself. */
export function shopStaff(
  { DB: db, SITE_ORIGIN: siteOrigin }: ShopBindings,
  config: BuiltinConfig,
  release: Release,
  visitor: Parameters<Release["within"]>[2],
) {
  return {
    commerce: config.commerce && open(db).commerce,
    orders: config.orders && openOrders(db, config),
    orderUrl: config.orders && new URL(config.orders.path, siteOrigin).href,
    sales: (checkoutIds: readonly string[]) =>
      release.within(
        "orders",
        Effect.flatMap(Effect.serviceOption(Payments), (payments) =>
          Option.isSome(payments)
            ? payments.value.sales(checkoutIds)
            : Effect.succeed<ReadonlyMap<string, Sale>>(new Map()),
        ),
        visitor,
      ),
  };
}
