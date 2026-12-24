import type { D1Database, RateLimit } from "@cloudflare/workers-types";
import { makeAccess, purchases } from "@pakshi/access-runtime";
import { Purchases } from "@pakshi/access-service";
import * as Commerce from "@pakshi/commerce-runtime";
import { Customers } from "@pakshi/customer-service";
import { customers as customerService, makeCustomers } from "@pakshi/customers-runtime";
import { Orders } from "@pakshi/order-service";
import { makeOrders, orders as orderService } from "@pakshi/orders-runtime";
import { PaymentProvider, Payments, QuoteSource, type Sale } from "@pakshi/payment-service";
import {
  defineModule,
  Users,
  type Json,
  type JsonObject,
  type RuntimeModule,
} from "@pakshi/runtime";
import { Passes } from "@pakshi/subscription-service";
import { makeSubscriptions, passes } from "@pakshi/subscriptions-runtime";
import type {
  CheckoutResult,
  CheckoutStatus,
  Confirmation,
  PaymentsOptions,
  RefundInput,
} from "@repo/payments-contract";
import type { ModuleOperations } from "@repo/payments-contract/operations";
import { openDatabase, openRelease, type JobMessage } from "@repo/runtime-context";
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
const auth = defineModule({
  name: "auth",
  options: none,
  provides: [Users],
  layer: () =>
    Layer.succeed(Users, {
      current: (cookie) =>
        Effect.succeed({ id: cookie, name: cookie, email: cookie + "@walks.example" }),
    }),
  make: () => Effect.succeed({}),
});

/** A feature that is not a module yet, as the Runtime presents it. */
function feature<Service extends Context.Service.Any>(
  name: string,
  service: Service,
  layer: Layer.Layer<Context.Service.Identifier<Service>>,
  initialize: () => Effect.Effect<void>,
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
export interface Shared {
  readonly queue: JobMessage[];
  readonly guests: Map<string, string>;
  /** The key of the refund page that a test opened, by the name the test gave it. */
  readonly keys: Map<string, string>;
}
export const shared = (): Shared => ({ queue: [], guests: new Map(), keys: new Map() });

export interface Bindings {
  /** The Payments module. Its own tests use this package, so this package cannot import it. */
  readonly payments: RuntimeModule;
  readonly db: D1Database;
  readonly files: Parameters<typeof openRelease>[0]["files"];
  readonly limiter: RateLimit;
}

/** The features that are not modules yet, on one database. */
export function features(db: D1Database) {
  const customers = makeCustomers(db);
  const access = makeAccess({ db, customers });
  const subscriptions = makeSubscriptions({ db, customers, access: access.memberships });
  return { customers, access, subscriptions };
}

/** Deploys a release of a shop and runs it as its visitors, staff, providers and queue do. */
export const openSite = Effect.fnUntraced(function* (
  { payments, db, files, limiter }: Bindings,
  settings: Settings,
  { queue, guests, keys } = shared(),
) {
  const database = openDatabase(db);
  const { customers, access, subscriptions } = features(db);
  const {
    merchants = [new RefundingMerchant()],
    features: enabled = ["customers", "access", "subscriptions", "orders"],
    replacement,
  } = settings;
  const commerce = Commerce.makeCommerce({ db, database, discounts: settings.discounts ?? {} });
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
    customers: () => feature("customers", Customers, customerService(db), customers.initialize),
    access: () => feature("access", Purchases, purchases(access), access.initialize),
    subscriptions: () =>
      feature("subscriptions", Passes, passes(subscriptions), subscriptions.initialize),
    orders: () => feature("orders", Orders, orderService(orders), orders.initialize),
    commerce: () =>
      feature(
        "commerce",
        QuoteSource("commerce"),
        Commerce.quoteSource(commerce),
        commerce.initialize,
      ),
  };
  const release = yield* openRelease({
    db,
    files,
    limiter,
    images: {
      input() {
        throw new Error("A shop shows no images.");
      },
    },
    secrets: settings.secrets ?? {},
    queue: {
      send: async (message) => void queue.push(message),
      sendBatch: async (messages) => void queue.push(...messages.map(({ body }) => body)),
    },
    environment: {
      id: "walks",
      siteOrigin: "https://walks.example",
      publicUrl: "https://staff.walks.example/",
      mode: settings.simulated ? "simulated" : "live",
      preview: false,
      release: null,
    },
    site: { handlers: settings.onPaid ? ["event:checkout.paid"] : [], schedules: [] },
    modules: [
      {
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
      },
      ...(settings.providers ?? []),
      ...[
        ...(settings.signIn === false ? [] : [auth]),
        ...enabled.filter((name) => name !== replacement?.name).map((name) => modules[name]()),
        ...(replacement ? [replacement] : []),
        ...merchants.map(provider),
      ].map((module) => ({ module, options: {} })),
    ],
  });
  yield* release.prepare({ hides: false });

  const during = Effect.fnUntraced(function* <A>(
    run: (visit: Parameters<typeof release.webhook>[1]) => Effect.Effect<A, Error>,
  ) {
    const later: Promise<unknown>[] = [];
    const result = yield* Effect.exit(
      run({
        waitUntil: (work) => void later.push(work),
        callSite: async (_handler, job) => {
          await settings.onPaid?.(job);
          return null;
        },
      }),
    );
    yield* Effect.promise(() => Promise.all(later));
    return yield* result;
  });

  const invoke = <Result>(module: string, operation: string, input: Json, credentials = {}) =>
    during((visit) => release.invoke({ module, operation, input, credentials }, visit)).pipe(
      // SAFETY: The module encodes each result with the schema this contract type comes from.
      Effect.map((result) => result as Result),
    );
  /** Calls the SDK as the buyer, such as `user:kim` or `guest:harbour`. */
  const shop = Effect.fnUntraced(function* <Result>(operation: string, who: string, input: Json) {
    const [kind, name = ""] = who.split(":");
    if (kind === "user")
      return yield* invoke<Result>("payments", operation, input, { cookie: name });
    let guest = guests.get(name);
    if (!guest) {
      guest = yield* invoke<string>("guests", "issue", { credential: null });
      guests.set(name, guest);
    }
    return yield* invoke<Result>("payments", operation, input, { guest });
  });

  const staff = <Name extends keyof ModuleOperations>(
    operation: Name,
    input: InputOf<ModuleOperations[Name]>,
  ) => {
    const found = release.findStaffOperation(`/api/payments/${operation}`);
    if (!found?.run) throw new Error("Unknown staff operation.");
    const work = found.run(json(input));
    const member = { id: "priya", email: null, owner: false };
    return during((visit) => release.runStaff(work, { ...visit, staff: member })).pipe(
      // SAFETY: The module encodes each result with the schema this contract type comes from.
      Effect.map((result) => result as OutputOf<ModuleOperations[Name]>),
    );
  };

  /** Runs the queue. A failed job waits for the next call, as it would there. */
  const work = Effect.fnUntraced(function* () {
    const failed: JobMessage[] = [];
    for (let body = queue.shift(); body; body = queue.shift()) {
      const message = body;
      if (
        !(yield* during((visit) =>
          release.deliver({ body: message, attempts: 1, dead: false }, visit),
        ))
      )
        failed.push(message);
    }
    queue.push(...failed);
  });
  /** Runs what is due by now as well. */
  const drain = () => Effect.andThen(release.tick(), work());

  const check = (checkoutId: string, dead: boolean, name = "check") =>
    during((visit) => {
      const payload = { checkoutId };
      const body = { environment: "walks", id: name, module: "payments", name, payload };
      return release.deliver({ body, attempts: 1, dead }, visit);
    });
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
    for (const body of queue.splice(0))
      yield* during((visit) => release.deliver({ body, attempts: 11, dead: true }, visit));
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
    customers,
    access,
    subscriptions,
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
