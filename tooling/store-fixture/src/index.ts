import access from "@pakshi/access-runtime";
import { Memberships } from "@pakshi/access-service";
import * as Commerce from "@pakshi/commerce-runtime";
import { Customers } from "@pakshi/customer-service";
import customers from "@pakshi/customers-runtime";
import { Orders } from "@pakshi/order-service";
import { makeOrders, orders as orderService } from "@pakshi/orders-runtime";
import { PaymentProvider, Payments, QuoteSource, type Sale } from "@pakshi/payment-service";
import {
  Database,
  defineModule,
  type Json,
  type JsonObject,
  type RuntimeModule,
} from "@pakshi/runtime";
import { Passes } from "@pakshi/subscription-service";
import { makeSubscriptions } from "@pakshi/subscriptions-runtime";
import * as Modules from "@repo/module-fixture";
import type {
  CheckoutResult,
  CheckoutStatus,
  Confirmation,
  PaymentsOptions,
  RefundInput,
} from "@repo/payments-contract";
import type { ModuleOperations } from "@repo/payments-contract/operations";
import { openDatabase } from "@repo/runtime-context";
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

const openSubscriptions = Effect.gen(function* () {
  const services = {
    database: yield* Database,
    customers: yield* Customers,
    access: yield* Memberships,
  };
  return makeSubscriptions(services);
});
const subscriptionsModule = defineModule({
  name: "subscriptions",
  options: none,
  needs: [Customers, Memberships],
  provides: [Passes],
  layer: () => Layer.effect(Passes, openSubscriptions),
  make: Effect.fnUntraced(function* () {
    const { initialize } = yield* openSubscriptions;
    return { prepare: () => Effect.succeed(initialize()) };
  }),
});

/** What visitors own on this database, also while the site has switched the module off. */
export function records(bindings: Modules.Bindings) {
  const open = Modules.openModules(bindings, { modules: [Modules.auth, customers, access] });
  const visit = { waitUntil: () => {}, callSite: null };
  const service = Effect.fnUntraced(function* <Service, Value>(
    key: Context.Service<Service, Value>,
  ) {
    const { release } = yield* open;
    const found = yield* release.within("access", Effect.serviceOption(key), visit);
    return Option.getOrThrow(found);
  });
  const subscriptions = Effect.gen(function* () {
    return makeSubscriptions({
      database: openDatabase(bindings.db),
      customers: yield* service(Customers),
      access: yield* service(Memberships),
    });
  });
  const resources = Effect.fnUntraced(function* (
    userId: string,
    requested: readonly string[] | null = null,
  ) {
    const { call } = yield* open;
    return new Set(
      yield* call<string[]>("access", "resources", "user:" + userId, requested && [...requested]),
    );
  });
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
      get: (agreementId: string) => Effect.flatMap(subscriptions, ({ get }) => get(agreementId)),
      list: (userId: string) => Effect.flatMap(subscriptions, ({ list }) => list(userId)),
      cancelAtPeriodEnd: (agreementId: string) =>
        Effect.flatMap(subscriptions, ({ cancelAtPeriodEnd }) => cancelAtPeriodEnd(agreementId)),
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
  const orders = makeOrders({
    db,
    restoreStock: Effect.fnUntraced(function* ({
      reference: quoteId,
      idempotencyKey,
      lines,
      reason,
    }) {
      const { status } = yield* commerce.restock({ quoteId, idempotencyKey, lines, reason });
      if (status !== "saved") return yield* Effect.fail(status);
    }),
  });
  const modules = {
    customers,
    access,
    subscriptions: subscriptionsModule,
    orders: feature("orders", Orders, orderService(orders), orders.initialize),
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
