import type { PaymentWebhook, RefundInput } from "@pakshi/payments-runtime";
import { makeCheckout, type CheckoutOptions } from "@pakshi/payments-runtime/checkout";
import type { SiteUser } from "@repo/auth-contract/site";
import { Prepare } from "@repo/commerce-contract";
import { reportAccess } from "@repo/diagnostics";
import type { BuiltinConfig } from "@repo/module-plan";
import { AccessProblem, Confirm, Recovery, Start } from "@repo/payments-contract";
import type { Shop } from "@repo/payments-contract/api";
import { makeTestPayments } from "@repo/test-payments";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export interface ShopBindings {
  readonly DB: D1Database;
  readonly MODE?: string;
  readonly SITE_ORIGIN?: string;
  readonly PAYMENT_URL?: string;
}

interface ShopServices {
  /** Runs work after the reply. */
  readonly defer: (work: Effect.Effect<void>) => void;
  /** Tells the site about a paid checkout. Fails while its handlers may be changing. */
  readonly announce: NonNullable<CheckoutOptions["enqueuePaid"]>;
  readonly discounts?: CheckoutOptions["discounts"];
}

export function store(
  env: ShopBindings,
  config: BuiltinConfig,
  { defer, announce, discounts = {} }: ShopServices,
) {
  const { DB: db, SITE_ORIGIN: siteOrigin } = env;
  if (!config.payments) return;
  if (!siteOrigin || !env.PAYMENT_URL) throw new Error("Missing payment bindings.");
  if (env.MODE !== "simulated") throw new Error("Connect a payment provider before selling.");
  const base = new URL(env.PAYMENT_URL);
  const test = makeTestPayments({
    db,
    origin: base.origin,
    basePath: base.pathname,
    siteOrigin,
    merchant: "Pakshi test shop",
  });
  const { offers, presentation, returnPath } = config.payments;
  const checkout = makeCheckout({
    db,
    offers,
    presentation,
    discounts,
    enqueuePaid: announce,
    returnOrigin: new URL(returnPath, siteOrigin).href,
    provider: test.provider,
  });
  const notify = (event: PaymentWebhook) => Effect.runPromise(checkout.webhook(event));
  const deliver = () => defer(checkout.drain());
  return {
    checkout,
    deliver,
    staff: {
      commerce: config.commerce && checkout.commerce,
      orders: config.orders && checkout.orders,
      orderUrl: config.orders && new URL(config.orders.path, siteOrigin).href,
      payments: {
        staff: checkout.staff,
        reconcile: checkout.reconcile,
        refund: (input: RefundInput) =>
          Effect.tap(checkout.refund(input), (result) =>
            result.status === "succeeded" ? Effect.sync(deliver) : Effect.void,
          ),
      },
    },
    initialize: Effect.andThen(Effect.promise(test.initialize), checkout.initialize()),
    fetch: (request: Request) =>
      test.fetch(request, async (event) => {
        const accepted = await notify(event);
        if (accepted) deliver();
        return accepted;
      }),
    drain: Effect.andThen(
      Effect.promise(() => test.drain(notify)),
      checkout.drain(),
    ),
  };
}

type Operations = {
  [K in keyof Shop]: (input: Shop[K]["input"]) => Promise<Shop[K]["result"]>;
};

const strict = { onExcessProperty: "error" } as const;
const decodeStart = Schema.decodeUnknownOption(Start, strict);
const decodeRecovery = Schema.decodeUnknownOption(Recovery, strict);
const decodePrepare = Schema.decodeUnknownOption(Prepare, strict);
const decodeConfirm = Schema.decodeUnknownOption(Confirm, strict);
const decodeProblem = Schema.decodeUnknownOption(AccessProblem, strict);
const identifier = Schema.is(Schema.NonEmptyString.check(Schema.isMaxLength(256)));
const resources = Schema.is(Schema.NullOr(Schema.Array(Schema.NonEmptyString)));
const denied = { status: "forbidden" } as const;
const needsDelivery = Schema.is(
  Schema.Struct({ status: Schema.Literal("paid"), fulfilment: Schema.Literal("pending") }),
);

export interface Shopper {
  readonly user: SiteUser | null;
  readonly guestId: string | null;
}

export async function visitShop<K extends keyof Shop>(
  env: ShopBindings,
  config: BuiltinConfig,
  services: ShopServices,
  operation: K,
  input: Shop[K]["input"],
  { user, guestId }: Shopper,
): Promise<Shop[K]["result"]> {
  const shop = store(env, config, services);
  if (!shop) throw new Error("Payments are disabled.");
  const { checkout } = shop;
  const { commerce, orders, access, customers, subscriptions } = checkout;

  const guest = guestId ? "guest:" + guestId : null;
  const account = user && "user:" + user.id;
  const buyer = account ?? guest;
  async function participants() {
    if (!user) return {};
    const customerId = await Effect.runPromise(customers.resolve(user.id));
    return { customerId, ...(config.access && { recipientId: customerId }) };
  }
  const methods: Operations = {
    async start(request) {
      if (!buyer) return denied;
      const input = decodeStart(request);
      if (Option.isNone(input)) return { status: "invalid" };
      const { offer, recipient, subscriber, ...rest } = input.value;
      if ((recipient && recipient !== user?.id) || (subscriber && subscriber !== user?.id))
        return denied;
      return Effect.runPromise(
        checkout.start({
          ...rest,
          offer,
          buyer,
          ...(recipient && { recipientId: await Effect.runPromise(customers.resolve(recipient)) }),
          ...(subscriber && {
            subscriberId: await Effect.runPromise(customers.resolve(subscriber)),
          }),
        }),
      );
    },
    async status(checkoutId) {
      return buyer && identifier(checkoutId)
        ? Effect.runPromise(checkout.status({ checkoutId, buyer }))
        : null;
    },
    async recover(selection) {
      const input = decodeRecovery(selection);
      return buyer && Option.isSome(input)
        ? Effect.runPromise(checkout.recover({ ...input.value, buyer }))
        : null;
    },
    async cancel(selection) {
      const input = decodeRecovery(selection);
      return buyer && Option.isSome(input)
        ? Effect.runPromise(checkout.cancel({ ...input.value, buyer }))
        : null;
    },
    async catalogue(query) {
      return config.commerce ? Effect.runPromise(commerce.site.catalogue(query)) : null;
    },
    async cart(query) {
      return config.commerce && buyer
        ? Effect.runPromise(commerce.site.cart({ ...query, buyer }))
        : null;
    },
    async claimCart(input) {
      return config.commerce && account && guest
        ? Effect.runPromise(commerce.site.claimCart({ ...input, buyer: account, guest }))
        : denied;
    },
    async saveCart(edit) {
      return config.commerce && buyer
        ? Effect.runPromise(commerce.site.saveCart({ ...edit, buyer }))
        : denied;
    },
    async prepare(request) {
      if (!config.commerce || !buyer) return denied;
      const input = decodePrepare(request);
      if (Option.isNone(input)) return { status: "blocked", reason: "invalid" };
      return Effect.runPromise(
        commerce.site.prepare({ ...input.value, buyer, ...(await participants()) }),
      );
    },
    async confirm(request) {
      if (!config.commerce || !buyer) return denied;
      const input = decodeConfirm(request);
      if (Option.isNone(input)) return { status: "invalid" };
      return Effect.runPromise(
        checkout.confirm({ ...input.value, buyer, ...(await participants()) }),
      );
    },
    async order(query) {
      return config.orders ? Effect.runPromise(orders.site.get(query, buyer)) : null;
    },
    async byCheckout(query) {
      return config.orders ? Effect.runPromise(orders.site.byCheckout(query, buyer)) : null;
    },
    async resources(requested) {
      if (!config.access || !user || !resources(requested)) return [];
      const result = requested
        ? access.read.hasMany(user.id, requested)
        : access.read.resources(user.id);
      return [...(await Effect.runPromise(result))];
    },
    async reportProblem(request) {
      if (!config.access || !user) return denied;
      const problem = decodeProblem(request);
      if (Option.isNone(problem)) return { status: "invalid" };
      return Effect.runPromise(reportAccess(env.DB, access.read, user.id, problem.value));
    },
    async subscriptions() {
      if (!config.subscriptions || !user) return [];
      const passes = await Effect.runPromise(subscriptions.list(user.id));
      return passes.map(({ agreementId, plan, status, renews, startsAt, endsAt, paidThrough }) => ({
        agreementId,
        plan,
        status,
        renews,
        startsAt,
        endsAt,
        paidThrough,
      }));
    },
    async stopRenewals(agreementId) {
      if (!config.subscriptions || !user || !identifier(agreementId)) return false;
      const pass = await Effect.runPromise(subscriptions.get(agreementId));
      if (!pass || pass.customerId !== (await Effect.runPromise(customers.lookup(user.id))))
        return false;
      return Effect.runPromise(subscriptions.cancelAtPeriodEnd(agreementId));
    },
  };
  const result = await methods[operation](input);
  if (needsDelivery(result)) shop.deliver();
  return result;
}
