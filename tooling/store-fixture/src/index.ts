import access from "@pakshi/access-runtime";
import * as Commerce from "@pakshi/commerce-runtime";
import { Customers } from "@pakshi/customer-service";
import customers from "@pakshi/customers-runtime";
import ordersModule from "@pakshi/orders-runtime";
import { PaymentProvider, Payments, QuoteSource, type Sale } from "@pakshi/payment-service";
import { defineModule, type Json, type JsonObject, type RuntimeModule } from "@pakshi/runtime";
import subscriptions from "@pakshi/subscriptions-runtime";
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
import { openDatabase } from "@repo/runtime-context";
import type { HealthProblem } from "@repo/studio-contract/site";
import type { Pass } from "@repo/subscriptions-contract";
import { Context, Effect, Layer, Option, Schema } from "effect";

import { RefundingMerchant, type Merchant } from "./merchant.ts";

export { Merchant, RefundingMerchant } from "./merchant.ts";

type Feature = "customers" | "access" | "subscriptions" | "orders" | "commerce";

export interface Settings {
  readonly merchants?: readonly Merchant[];
  readonly offers?: PaymentsOptions["offers"];
  readonly tax?: PaymentsOptions["tax"];
  readonly presentation?: PaymentsOptions["presentation"];
  readonly discounts?: Commerce.CommerceOptions["discounts"];
  /** Real provider modules, with the site's options and the operator's settings for them. */
  readonly providers?: readonly { readonly module: RuntimeModule; readonly options: JsonObject }[];
  readonly secrets?: Readonly<Record<string, string>>;
  readonly signIn?: boolean;
  /** Runs without real providers, as a preview does. */
  readonly simulated?: boolean;
  /** The features this release has switched on besides Payments and sign-in. */
  readonly features?: readonly Feature[];
  /** Takes the place of the feature of the same name. */
  readonly replacement?: RuntimeModule;
  /** What the site does when it hears about a sale. */
  readonly onPaid?: (checkout: Json) => Promise<void>;
}

const none = Schema.Struct({});

/** A feature that is not a module yet, as the Runtime presents it. */
function feature<Service extends Context.Service.Any>(
  name: string,
  service: Service,
  layer: Layer.Layer<Context.Service.Identifier<Service>>,
  initialize: () => Effect.Effect<void, Error>,
) {
  return defineModule({
    name,
    options: none,
    provides: [service],
    layer: () => layer,
    make: () => Effect.succeed({ prepare: () => Effect.succeed(initialize()) }),
  });
}

const provider = (merchant: Merchant) =>
  defineModule({
    name: merchant.provider,
    options: none,
    provides: [PaymentProvider(merchant.provider)],
    layer: () =>
      Layer.succeed(PaymentProvider(merchant.provider), { connect: Effect.succeed(merchant) }),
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
  const commerce = Commerce.makeCommerce({
    db,
    database: openDatabase(db),
    discounts: settings.discounts ?? {},
  });
  const modules = {
    customers,
    access,
    subscriptions,
    orders: { module: ordersModule, options: { path: "/order" } },
    commerce: feature(
      "commerce",
      QuoteSource("commerce"),
      Commerce.quoteSource(commerce),
      commerce.initialize,
    ),
  };
  const checkout = {
    module: payments,
    options: {
      providers: [
        ...merchants.map((merchant) => merchant.provider),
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
        ...merchants.map(provider),
      ],
      secrets: settings.secrets ?? {},
      simulated: settings.simulated ?? false,
      handlers: onPaid
        ? { "event:checkout.paid": async (event) => (await onPaid(event)) ?? null }
        : {},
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

  const check = (checkoutId: string, dead: boolean, name = "check") => {
    const job = { environment: "walks", id: name, module: "payments", name };
    return deliver({ ...job, payload: { checkoutId } }, { dead });
  };
  /** The queue takes the planned check of a checkout and then gives up on it. */
  const loseCheck = Effect.fnUntraced(function* (checkoutId: string) {
    yield* Effect.promise(() => db.prepare("DELETE FROM jobs_saved WHERE name = 'check'").run());
    yield* check(checkoutId, true);
  });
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
    start: ({ buyer: who, ...input }: { buyer: string } & Record<string, string>) =>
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
    get,
    balance: (checkoutId: string) => Effect.map(get(checkoutId), ({ balance }) => balance),
    work,
    drain,
    /** Runs the check of one checkout, as if its time had come. */
    checkNow: (checkoutId: string) => check(checkoutId, false),
    checkRefundsNow: (checkoutId: string) => check(checkoutId, false, "check-refunds"),
    /** The queue can send a message twice. */
    deliverAgain: (checkoutId: string) => check(checkoutId, false, "deliver"),
    loseCheck,
    loseQueue,
    waiting,
    /** What Activity says needs a person. */
    problems: () => open.staff<readonly HealthProblem[]>("jobs", "health", null),
    /** How many copies of a job the queue holds. */
    queued: (name: string) => queue.filter((job: { name: string }) => job.name === name).length,
    giveUp,
  };
});

export interface Claim {
  readonly buyer: string;
  readonly source: string;
  readonly quoteId: string;
  readonly presentation?: "hosted" | "embedded";
}
export type Site = Effect.Success<ReturnType<typeof openSite>>;
