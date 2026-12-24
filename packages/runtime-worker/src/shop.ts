/**
 * TEMPORARY. Presents Orders and Commerce as modules, so
 * Payments finds their services. Each port deletes its function here.
 */
import { Purchases } from "@pakshi/access-service";
import { makeCommerce, quoteSource, type CommerceOptions } from "@pakshi/commerce-runtime";
import { Customers } from "@pakshi/customer-service";
import { Orders } from "@pakshi/order-service";
import { makeOrders, orders as orderService } from "@pakshi/orders-runtime";
import { Payments, QuoteSource, type Sale } from "@pakshi/payment-service";
import {
  Caller,
  defineModule,
  group,
  Invocation,
  screen,
  Site,
  type RuntimeModule,
} from "@pakshi/runtime";
import type { SiteUser } from "@repo/auth-contract/site";
import { DiscountProposal, Prepare, type DiscountInput } from "@repo/commerce-contract";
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

function ordersModule(db: D1Database, config: BuiltinConfig) {
  const orders = openOrders(db, config);
  return defineModule({
    name: "orders",
    options: none,
    permissions: {
      read: {
        label: { en: "View orders", fr: "Consulter les commandes" },
        help: {
          en: "Search orders and see customer and delivery details.",
          fr: "Rechercher les commandes et consulter les coordonnées des clients et les détails de livraison.",
        },
      },
      manage: {
        label: { en: "Manage orders", fr: "Gérer les commandes" },
        help: {
          en: "Update fulfilment, record returns and issue private order links.",
          fr: "Traiter les commandes, enregistrer les retours et créer des liens privés de suivi.",
        },
        needs: "read",
      },
    },
    needs: [Payments],
    provides: [Orders],
    layer: () => orderService(orders),
    make: () =>
      Effect.succeed({
        studio: [
          screen("/orders", {
            label: { en: "Orders", fr: "Commandes" },
            icon: "package",
            permission: ["read", "manage"],
          }),
        ],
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
    permissions: {
      manage: {
        label: { en: "Manage the store", fr: "Gérer la boutique" },
        help: {
          en: "Edit products, stock, prices, taxes, shipping, discounts and gift cards.",
          fr: "Modifier les produits, les stocks, les prix, les taxes, la livraison, les remises et les cartes cadeaux.",
        },
      },
    },
    needs: [Payments, Orders],
    provides: [QuoteSource("commerce")],
    layer: () => quoteSource(commerce),
    make: Effect.fnUntraced(function* () {
      const site = yield* Site;
      const customers = Option.getOrNull(yield* Effect.serviceOption(Customers));
      const sellsAccess = Option.isSome(yield* Effect.serviceOption(Purchases));
      const { cart, claimCart, saveCart, catalogue } = commerce.site;
      return {
        studio: [
          group("store", { label: { en: "Store", fr: "Boutique" }, icon: "store" }, [
            screen("/store/products", {
              label: { en: "Products", fr: "Produits" },
              permission: "manage",
            }),
            screen("/store/stock", { label: "Stock", permission: "manage" }),
            screen("/store/regions", {
              label: { en: "Regions and delivery", fr: "Régions et livraison" },
              permission: "manage",
            }),
            screen("/store/discounts", {
              label: { en: "Discount codes", fr: "Codes de réduction" },
              permission: "manage",
            }),
            screen("/store/gift-cards", {
              label: { en: "Gift cards", fr: "Cartes cadeaux" },
              permission: "manage",
            }),
          ]),
        ],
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
