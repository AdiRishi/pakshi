import type { PaymentWebhook, RefundInput } from "@pakshi/payments-runtime";
import { makeCheckout, type CheckoutOptions } from "@pakshi/payments-runtime/checkout";
import type { SiteUser } from "@repo/auth-contract/site";
import { Prepare } from "@repo/commerce-contract";
import { reportAccess } from "@repo/diagnostics";
import { AccessProblem, Confirm, Recovery, Start } from "@repo/payments-contract";
import type { Shop, Visitor } from "@repo/payments-contract/api";
import { checkoutPaid } from "@repo/site-callbacks";
import { makeTestPayments } from "@repo/test-payments";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { identifyGuest } from "./guests.ts";
import { activeRelease, runtimeJobs, type ReleaseBindings } from "./release.ts";

export interface ShopBindings extends ReleaseBindings {
  readonly PAYMENT_URL?: string;
}

export function store(
  env: ShopBindings,
  context: ExecutionContext,
  {
    discounts = {},
    handlersReady = false,
  }: { discounts?: CheckoutOptions["discounts"]; handlersReady?: boolean } = {},
) {
  const { CONFIG: config, DB: db, SITE_ORIGIN: siteOrigin } = env;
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
    enqueuePaid: Effect.fnUntraced(function* ({ checkoutId: id, offer, recipientId, resources }) {
      // The old handler list would discard this event, so leave it saved until the switch ends.
      const ready = env.STAFF_PROJECT
        ? yield* Effect.promise(async () => (await activeRelease(env)) !== undefined)
        : handlersReady;
      if (!ready) return yield* Effect.fail("The release's handlers are not registered yet.");
      yield* runtimeJobs(env).emit(checkoutPaid({ id, offer, recipientId, resources }));
    }),
    returnOrigin: new URL(returnPath, siteOrigin).href,
    provider: test.provider,
  });
  const notify = (event: PaymentWebhook) => Effect.runPromise(checkout.webhook(event));
  const deliver = () => context.waitUntil(Effect.runPromise(checkout.drain()));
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

export async function visitShop<K extends keyof Shop>(
  env: ShopBindings,
  operation: K,
  input: Shop[K]["input"],
  visitor: Visitor,
  user: SiteUser | null,
  context: ExecutionContext,
  discounts?: CheckoutOptions["discounts"],
): Promise<Shop[K]["result"]> {
  const shop = store(env, context, { discounts });
  if (!shop) throw new Error("Payments are disabled.");
  const { checkout } = shop;
  const { commerce, orders, access, customers, subscriptions } = checkout;
  const config = env.CONFIG;

  const guestId =
    (!user || operation === "claimCart") &&
    visitor.guest &&
    (await Effect.runPromise(identifyGuest(env.DB, visitor.guest)));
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
  if (!Object.hasOwn(methods, operation)) throw new Error("Unknown shop operation.");
  const result = await methods[operation](input);
  if (needsDelivery(result)) shop.deliver();
  return result;
}
