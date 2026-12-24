/**
 * TEMPORARY. Presents Subscriptions, Orders and Commerce as modules, so
 * Payments finds their services. Each port deletes its function here.
 */
import { Memberships, Purchases } from "@pakshi/access-service";
import { makeCommerce, quoteSource, type CommerceOptions } from "@pakshi/commerce-runtime";
import { Customers } from "@pakshi/customer-service";
import { Orders } from "@pakshi/order-service";
import { makeOrders, orders as orderService } from "@pakshi/orders-runtime";
import { Payments, QuoteSource, type Sale } from "@pakshi/payment-service";
import {
  Caller,
  Database,
  defineModule,
  Invocation,
  Site,
  type RuntimeModule,
} from "@pakshi/runtime";
import { Passes } from "@pakshi/subscription-service";
import { makeSubscriptions } from "@pakshi/subscriptions-runtime";
import type { SiteUser } from "@repo/auth-contract/site";
import { DiscountProposal, Prepare, type DiscountInput } from "@repo/commerce-contract";
import type { BuiltinConfig } from "@repo/module-plan";
import type { Shop } from "@repo/payments-contract/api";
import { openDatabase, type Release } from "@repo/runtime-context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { unported } from "./unported.ts";

export interface ShopBindings {
  readonly DB: D1Database;
  readonly SITE_ORIGIN?: string;
}

type Discounts = NonNullable<CommerceOptions["discounts"]>;

const open = (db: D1Database, discounts: Discounts = {}) =>
  makeCommerce({ db, database: openDatabase(db), discounts });

function openOrders(db: D1Database, config: BuiltinConfig) {
  const commerce = open(db);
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
const identifier = Schema.is(Schema.NonEmptyString.check(Schema.isMaxLength(256)));
const decodePrepare = Schema.decodeUnknownOption(Prepare, strict);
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

const openSubscriptions = Effect.gen(function* () {
  const database = yield* Database;
  const customers = yield* Customers;
  return makeSubscriptions({ database, customers, access: yield* Memberships });
});

const subscriptionsModule = defineModule({
  name: "subscriptions",
  options: none,
  needs: [Customers, Memberships],
  provides: [Passes],
  layer: () => Layer.effect(Passes, openSubscriptions),
  make: Effect.fnUntraced(function* () {
    const customers = yield* Customers;
    const subscriptions = yield* openSubscriptions;
    return {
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
    };
  }),
});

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

function commerceModule(db: D1Database, handlers: readonly string[]) {
  const commerce = open(db);
  return defineModule({
    name: "commerce",
    options: none,
    needs: [Payments, Orders],
    provides: [QuoteSource("commerce")],
    layer: () => quoteSource(commerce),
    make: Effect.fnUntraced(function* () {
      const site = yield* Site;
      const customers = Option.getOrNull(yield* Effect.serviceOption(Customers));
      const sellsAccess = Option.isSome(yield* Effect.serviceOption(Purchases));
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
              const { user } = shopper;
              const customerId = user && customers ? yield* customers.resolve(user.id) : null;
              const { prepare } = open(db, yield* siteDiscounts(site, handlers)).site;
              return yield* prepare({
                ...input.value,
                buyer,
                ...(customerId && { customerId }),
                ...(customerId && sellsAccess && { recipientId: customerId }),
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
  if (config.subscriptions) modules.push(subscriptionsModule);
  if (config.orders) modules.push(ordersModule(db, config));
  if (config.commerce) modules.push(commerceModule(db, handlers));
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
    commerce: config.commerce && open(db),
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
