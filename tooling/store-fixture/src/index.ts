import access from "@pakshi/access-runtime";
import commerceModule from "@pakshi/commerce-runtime";
import { Customers } from "@pakshi/customer-service";
import customers from "@pakshi/customers-runtime";
import ordersModule from "@pakshi/orders-runtime";
import { PaymentProvider, Payments, type Sale } from "@pakshi/payment-service";
import { defineModule, type Json, type JsonObject, type RuntimeModule } from "@pakshi/runtime";
import subscriptions from "@pakshi/subscriptions-runtime";
import type {
  Cart,
  CartQuery,
  Catalogue,
  CatalogueQuery,
  DiscountInput,
  DiscountProposal,
  Prepare,
  PrepareResult,
  SaveCart,
  SaveResult,
} from "@repo/commerce-contract";
import type { ModuleOperations as CommerceOperations } from "@repo/commerce-contract/operations";
import * as Modules from "@repo/module-fixture";
import type {
  Order,
  OrderByCheckout,
  OrderChange,
  OrderList,
  OrderLookup,
  OrderQuery,
} from "@repo/orders-contract";
import type { ModuleOperations as OrdersOperations } from "@repo/orders-contract/operations";
import type {
  CheckoutResult,
  CheckoutStatus,
  Confirmation,
  PaymentsOptions,
  RefundInput,
} from "@repo/payments-contract";
import type { ModuleOperations } from "@repo/payments-contract/operations";
import type { HealthProblem } from "@repo/studio-contract/site";
import type { Pass } from "@repo/subscriptions-contract";
import { Context, Effect, Layer, Option, Schema } from "effect";

import { RefundingMerchant, type Merchant } from "./merchant.ts";

export { Merchant, RefundingMerchant } from "./merchant.ts";

/** What the site's code takes off a line, by the variant's ID. */
export type Discounts = Readonly<
  Record<string, (input: DiscountInput) => DiscountProposal | Promise<DiscountProposal>>
>;

type Feature = "customers" | "access" | "subscriptions" | "orders" | "commerce";

export interface Settings {
  readonly merchants?: readonly Merchant[];
  readonly offers?: PaymentsOptions["offers"];
  readonly tax?: PaymentsOptions["tax"];
  readonly presentation?: PaymentsOptions["presentation"];
  readonly discounts?: Discounts;
  /** Real provider modules, with the site's options and the operator's settings for them. */
  readonly providers?: readonly { readonly module: RuntimeModule; readonly options: JsonObject }[];
  readonly secrets?: Readonly<Record<string, string>>;
  /** The names of the settings that the operator gives with this release. Leave it out to try none. */
  readonly given?: readonly string[];
  readonly signIn?: boolean;
  /** Runs without real providers, as a local site does. */
  readonly simulated?: boolean;
  /** The features this release has switched on besides Payments and sign-in. */
  readonly features?: readonly Feature[];
  /** The groups of customers that Commerce has prices for. */
  readonly groups?: Readonly<Record<string, string>>;
  /** Takes the place of the feature of the same name. */
  readonly replacement?: RuntimeModule;
  /** What the site does when it hears about a sale. */
  readonly onPaid?: (checkout: Json) => Promise<void>;
}

const none = Schema.Struct({});

/** A provider's module. The first of these accounts takes new payments. */
const provider = (name: string, accounts: readonly Merchant[]) =>
  defineModule({
    name,
    options: none,
    provides: [PaymentProvider(name)],
    layer: () =>
      Layer.succeed(PaymentProvider(name), {
        connect: Effect.succeed(
          accounts.map((adapter, index) => ({
            adapter,
            settings: ["MERCHANT", "KEY", "WEBHOOK_SECRET"].map((name) =>
              index === 0 ? name : "OLD_" + name,
            ),
          })),
        ),
      }),
    make: () => Effect.succeed({}),
  });

// oxlint-disable-next-line anti-slop/no-object-parameters -- As the SDK's own `Connection` does.
const json = (value: Json | object): Json => JSON.parse(JSON.stringify(value));
type InputOf<Operation> = Operation extends { input?: (input: infer Value) => void }
  ? Value
  : never;
type OutputOf<Operation> = Operation extends { output?: infer Value }
  ? Exclude<Value, undefined>
  : never;

/** What outlives a release: its queue, and what visitors and staff have in their browsers. */
export interface Shared extends Modules.Shared {
  /** The key of the refund page that a test opened, by the name the test gave it. */
  readonly keys: Map<string, string>;
}
export const shared = (): Shared => ({ ...Modules.shared(), keys: new Map() });

export interface Bindings extends Modules.Bindings {
  /** The Payments module. Its own tests use this package, so this package cannot import it. */
  readonly payments: RuntimeModule;
}

/** What visitors own on this database, also while the site has switched the module off. */
export function records(bindings: Modules.Bindings) {
  const open = Modules.openModules(bindings, {
    modules: [Modules.auth, customers, access, subscriptions],
  });
  const visit = { waitUntil: () => {}, callSite: null };
  const service = Effect.fnUntraced(function* <Service, Value>(
    key: Context.Service<Service, Value>,
  ) {
    const { release } = yield* open;
    const found = yield* release.within("access", Effect.serviceOption(key), visit);
    return Option.getOrThrow(found);
  });
  const ask = Effect.fnUntraced(function* <Result>(
    module: string,
    operation: string,
    userId: string,
    input: Json,
  ) {
    const { call } = yield* open;
    return yield* call<Result>(module, operation, "user:" + userId, input);
  });
  const resources = (userId: string, requested: string[] | null = null) =>
    Effect.map(ask<string[]>("access", "resources", userId, requested), (found) => new Set(found));
  const passes = (userId: string) => ask<Pass[]>("subscriptions", "list", userId, null);
  return {
    customers: {
      resolve: (userId: string) =>
        Effect.flatMap(service(Customers), ({ resolve }) => resolve(userId)),
      lookup: (userId: string) =>
        Effect.flatMap(service(Customers), ({ lookup }) => lookup(userId)),
    },
    access: {
      resources: (userId: string) => resources(userId),
      has: (userId: string, resource: string) =>
        Effect.map(resources(userId, [resource]), (open) => open.has(resource)),
    },
    subscriptions: {
      list: passes,
      get: (userId: string, agreementId: string) =>
        Effect.map(passes(userId), (all) => all.find((pass) => pass.agreementId === agreementId)),
      cancelAtPeriodEnd: (userId: string, agreementId: string) =>
        ask<boolean>("subscriptions", "cancelAtPeriodEnd", userId, agreementId),
    },
  };
}

/** Deploys a release of a shop and runs it as its visitors, staff, providers and queue do. */
export const openSite = Effect.fnUntraced(function* (
  { payments, ...bindings }: Bindings,
  settings: Settings,
  { keys, ...kept } = shared(),
) {
  const { db } = bindings;
  const { onPaid } = settings;
  const {
    merchants = [new RefundingMerchant()],
    features: enabled = ["customers", "access", "subscriptions", "orders"],
    replacement,
  } = settings;
  const connected = Map.groupBy(merchants, ({ provider: name }) => name);
  const modules = {
    customers,
    access,
    subscriptions,
    orders: { module: ordersModule, options: { path: "/order" } },
    commerce: { module: commerceModule, options: { groups: settings.groups ?? {} } },
  };
  const checkout = {
    module: payments,
    options: {
      providers: [
        ...connected.keys(),
        ...(settings.providers ?? []).map(({ module }) => module.name),
      ],
      offers: json(settings.offers ?? {}),
      tax: json(settings.tax ?? { mode: "inclusive", rates: { standard: 2000 } }),
      presentation: settings.presentation ?? "hosted",
      returnPath: "/",
    },
  };
  const open = yield* Modules.openModules(
    bindings,
    {
      modules: [
        checkout,
        ...(settings.providers ?? []),
        ...(settings.signIn === false ? [] : [Modules.auth]),
        ...enabled.filter((name) => name !== replacement?.name).map((name) => modules[name]),
        ...(replacement ? [replacement] : []),
        ...Array.from(connected, ([name, accounts]) => provider(name, accounts)),
      ],
      secrets: settings.secrets ?? {},
      ...(settings.given && { given: settings.given }),
      simulated: settings.simulated ?? false,
      handlers: {
        ...(onPaid && { "event:checkout.paid": async (event) => (await onPaid(event)) ?? null }),
        ...Object.fromEntries(
          Object.entries(settings.discounts ?? {}).map(([variantId, discount]) => [
            "hook:discount." + variantId,
            // SAFETY: Commerce asks for a discount in this form.
            async (input: Json) => discount(input as DiscountInput),
          ]),
        ),
      },
    },
    kept,
  );
  const { release, during, call, deliver, work, drain } = open;
  const { queue } = kept;
  const shop = <Result>(operation: string, who: string, input: Json) =>
    call<Result>("payments", operation, who, input);
  const staff = <Name extends keyof ModuleOperations>(
    operation: Name,
    input: InputOf<ModuleOperations[Name]>,
  ) => open.staff<OutputOf<ModuleOperations[Name]>>("payments", operation, json(input));

  const order = <Name extends keyof OrdersOperations>(
    operation: Name,
    input: InputOf<OrdersOperations[Name]>,
  ) => open.staff<OutputOf<OrdersOperations[Name]>>("orders", operation, json(input));
  /** Orders as the buyer and staff see them. Without a buyer, a stranger asks. */
  const orders = {
    site: {
      get: ({ orderId, token }: OrderQuery, who: string | null) =>
        call<Order | null>("orders", "get", who ?? "guest:stranger", {
          orderId,
          ...(token !== undefined && { token }),
        }),
      byCheckout: ({ checkoutId }: OrderByCheckout, who: string | null) =>
        call<Order | null>("orders", "byCheckout", who ?? "guest:stranger", { checkoutId }),
    },
    staff: {
      list: (query: OrderList = {}) => order("list", query),
      get: ({ orderId }: OrderLookup) => order("get", { orderId }),
      update: (change: OrderChange) => order("update", change),
      issueLink: Effect.fnUntraced(function* ({ orderId }: OrderLookup) {
        const link = yield* order("issueLink", { orderId });
        const token = link && new URLSearchParams(new URL(link.url).hash.slice(1)).get("token");
        return token ? { orderId, token } : null;
      }),
      restock: ({ orderId }: OrderLookup) => order("restock", { orderId }),
    },
  };

  const store =
    <Name extends keyof CommerceOperations>(operation: Name) =>
    (input: InputOf<CommerceOperations[Name]>) =>
      open.staff<OutputOf<CommerceOperations[Name]>>("commerce", operation, input && json(input));
  const basket = <Result>(
    operation: string,
    { buyer: who, ...input }: { readonly buyer: string },
  ) => call<Result>("commerce", operation, who, json(input));
  /** The shop as its visitors and staff see it. */
  const commerce = {
    site: {
      cart: (key: CartQuery & { readonly buyer: string }) => basket<Cart | null>("cart", key),
      saveCart: (edit: SaveCart & { readonly buyer: string }) =>
        basket<SaveResult>("saveCart", edit),
      prepare: (request: Prepare & { readonly buyer: string }) =>
        basket<PrepareResult>("prepare", request),
      catalogue: (query: CatalogueQuery & { readonly buyer: string }) =>
        basket<Catalogue | null>("catalogue", query),
    },
    staff: {
      priceLists: () =>
        open.staff<{ readonly items: readonly JsonObject[] }>("commerce", "price-lists.list", {}),
      addPriceList: (key: string, values: JsonObject) =>
        open.staff<{ readonly status: string }>("commerce", "price-lists.create", { key, values }),
      overview: () => store("overview")(null),
      saveProduct: store("saveProduct"),
      saveVariant: store("saveVariant"),
      savePrice: store("savePrice"),
      saveTax: store("saveTax"),
      saveShipping: store("saveShipping"),
      saveDiscount: store("saveDiscount"),
      adjustStock: store("adjustStock"),
      issueGiftCard: store("issueGiftCard"),
      stockChanges: store("stockChanges"),
      giftChanges: store("giftChanges"),
    },
  };

  const check = (checkoutId: string, dead: boolean, name = "check") => {
    const job = { id: name, module: "payments", name };
    return deliver({ ...job, payload: { checkoutId } }, { dead });
  };
  /** What a restore or a local restart does to work that has left the database. */
  const loseQueue = () =>
    Effect.promise(async () => {
      queue.length = 0;
      await db.prepare("DELETE FROM jobs_saved").run();
    });
  const waiting = () =>
    Effect.promise(async () => (await db.prepare("SELECT name FROM jobs_saved").all()).results);

  /** The queue gives up on every job that is still failing. */
  const giveUp = Effect.fnUntraced(function* () {
    for (const body of queue.splice(0)) yield* deliver(body, { attempts: 11, dead: true });
  });

  /** Staff open the refund page first, which gives them the key. A test names it to repeat it. */
  const refund = Effect.fnUntraced(function* ({
    checkoutId,
    idempotencyKey: name,
    amount,
  }: RefundInput) {
    let key = keys.get(name);
    if (!key) {
      const payment = yield* staff("get", { checkoutId });
      key = payment?.balance.nextKey ?? name;
      if (payment?.balance.nextKey) keys.set(name, key);
    }
    return yield* staff("refund", { checkoutId, amount, idempotencyKey: key });
  });

  const get = Effect.fnUntraced(function* (checkoutId: string) {
    const payment = yield* staff("get", { checkoutId });
    if (!payment) throw new Error("Missing payment");
    return payment;
  });

  /** What Payments tells the other modules about these checkouts. */
  const sales = (checkoutIds: readonly string[]) =>
    during((visit) =>
      release.within(
        "orders",
        Effect.flatMap(Effect.serviceOption(Payments), (service) =>
          Option.isSome(service)
            ? service.value.sales(checkoutIds)
            : Effect.succeed<ReadonlyMap<string, Sale>>(new Map()),
        ),
        visit,
      ),
    );

  return {
    release,
    ...records(bindings),
    commerce,
    orders,
    sales,
    start: ({ buyer: who, ...input }: { readonly buyer: string } & Purchase) =>
      shop<CheckoutResult>("start", who, input),
    confirm: ({ buyer: who, source, quoteId, ...rest }: Claim) =>
      shop<Confirmation>("confirm", who, { source, quoteId, ...rest }),
    recover: ({ buyer: who, ...key }: { buyer: string } & Record<string, string>) =>
      shop<CheckoutStatus | null>("recover", who, key),
    cancel: ({ buyer: who, ...key }: { buyer: string } & Record<string, string>) =>
      shop<CheckoutStatus | null>("cancel", who, key),
    status: ({ buyer: who, checkoutId }: { buyer: string; checkoutId: string }) =>
      shop<CheckoutStatus | null>("status", who, checkoutId),
    /** Opens a public address of the module, as a browser or a provider does. */
    visit: (request: Request) => during((visit) => release.webhook(request, visit)),
    webhook: ({ provider: name, ...init }: ReturnType<Merchant["notice"]>) =>
      during((visit) =>
        release.webhook(
          new Request(`https://staff.walks.example/webhooks/payments/${name}`, {
            method: "POST",
            ...init,
          }),
          visit,
        ),
      ).pipe(Effect.map(({ status }) => status === 200)),
    reconcile: (checkoutId: string) => staff("reconcile", { checkoutId }),
    refund,
    staff,
    download: open.download,
    get,
    balance: (checkoutId: string) => Effect.map(get(checkoutId), ({ balance }) => balance),
    work,
    drain,
    checkRefundsNow: (checkoutId: string) => check(checkoutId, false, "check-refunds"),
    /** The queue can send a message twice. */
    deliverAgain: (checkoutId: string) => check(checkoutId, false, "deliver"),
    loseQueue,
    waiting,
    /** What each module does once a day with what nobody finished. */
    cleanUp: Effect.fnUntraced(function* () {
      yield* open.runSchedule("payments", "delete-unpaid-checkouts");
      if (enabled.includes("commerce")) yield* open.runSchedule("commerce", "delete-old-baskets");
    }),
    /** What Activity says needs a person. */
    problems: () => open.staff<readonly HealthProblem[]>("jobs", "health", null),
    /** How many copies of a job the queue holds. */
    queued: (name: string) => queue.filter((job: { name: string }) => job.name === name).length,
    giveUp,
  };
});

/** A purchase as a browser can send it, with anything in it. */
type Purchase = Readonly<Record<string, string | JsonObject>>;

export interface Claim {
  readonly buyer: string;
  readonly source: string;
  readonly quoteId: string;
  readonly presentation?: "hosted" | "embedded";
}
export type Site = Effect.Success<ReturnType<typeof openSite>>;
