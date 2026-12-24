import { Purchases } from "@pakshi/access-service";
import { Customers } from "@pakshi/customer-service";
import { Orders } from "@pakshi/order-service";
import {
  PaymentProvider,
  Payments,
  QuoteSource,
  type PaymentAccount,
} from "@pakshi/payment-service";
import {
  Caller,
  Database,
  defineModule,
  Environment,
  handleJob,
  InvalidRelease,
  Jobs,
  Limiter,
  operation,
  personInStudio,
  screen,
  staffOperation,
  staffRequest,
  Users,
  type InvocationServices,
  type RequestHandler,
} from "@pakshi/runtime";
import { Passes } from "@pakshi/subscription-service";
import {
  CheckoutResult,
  CheckoutStatus,
  Confirm,
  Confirmation,
  PaymentDetail,
  PaymentList,
  PaymentPage,
  PaymentsOptions,
  Reconciliation,
  Recovery,
  RefundInput,
  RefundResult,
  SettleInput,
  SettleResult,
  Start,
} from "@repo/payments-contract";
import { settingPrefix } from "@repo/protocol";
import { accountContact } from "@repo/quotes";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { checkAccounts, tryAccounts } from "./accounts.js";
import { openCheckout, type CheckoutKey } from "./checkout.js";
import { hour, openCheckouts, type Account, type Checkouts } from "./checkouts.js";
import { openDelivery } from "./delivery.js";
import { decodePaymentExport, exportPayments } from "./export.js";
import { Check, CheckRefunds, Deliver, ReadNotice, Resume } from "./jobs.js";
import { openPayments } from "./payments.js";
import { openRefunds } from "./refunds.js";
import { openStaff } from "./staff.js";
import { migrations } from "./tables.js";
import { openTestMerchant, testMerchant } from "./test-merchant.js";
import { checkPurchases, unfinished } from "./unfinished.js";

const Sale = Schema.Struct({ checkoutId: Schema.NonEmptyString });
const strict = { onExcessProperty: "error" } as const;
const decodeStart = Schema.decodeUnknownOption(Start, strict);
const decodeConfirm = Schema.decodeUnknownOption(Confirm, strict);
const decodeRecovery = Schema.decodeUnknownOption(Recovery, strict);
const invalid = (message: string) => new InvalidRelease({ message });

const list = new Intl.ListFormat("en");
const packages = {
  auth: "Auth with @pakshi/auth",
  access: "Access with @pakshi/access",
  subscriptions: "Subscriptions with @pakshi/subscriptions",
  orders: "Orders with @pakshi/orders",
} as const;

/** Names every module that the site's offers need and it does not have. */
const checkOffers = Effect.fnUntraced(function* ({ offers, tax }: PaymentsOptions) {
  const installed = {
    auth: Option.isSome(yield* Effect.serviceOption(Users)),
    access: Option.isSome(yield* Effect.serviceOption(Purchases)),
    subscriptions: Option.isSome(yield* Effect.serviceOption(Passes)),
    orders: Option.isSome(yield* Effect.serviceOption(Orders)),
  };
  const needs = {
    access: { gives: "grants access", modules: ["auth", "access"] },
    pass: { gives: "sells a pass", modules: ["auth", "access", "subscriptions"] },
    order: { gives: "is something to collect", modules: ["orders"] },
  } as const;
  for (const [offer, { fulfilment, taxClass }] of Object.entries(offers)) {
    const { gives, modules } = needs[fulfilment.kind];
    const missing = modules.filter((name) => !installed[name]).map((name) => packages[name]);
    if (missing.length)
      return yield* invalid(`The offer "${offer}" ${gives}. Enable ${list.format(missing)}.`);
    if (!Object.hasOwn(tax.rates, taxClass))
      return yield* invalid(`The offer "${offer}" has no rate for the tax class "${taxClass}".`);
  }
});

const connect = Effect.fnUntraced(function* (names: readonly string[]) {
  const connected: PaymentAccount[] = [];
  for (const name of names) {
    const found = yield* Effect.serviceOption(PaymentProvider(name));
    if (Option.isNone(found))
      return yield* invalid(
        `Payments cannot find the provider "${name}". Add its module to modules in pakshi.config.ts.`,
      );
    const accounts = yield* found.value.connect;
    if (new Set(accounts.map(({ adapter }) => adapter.merchant)).size < accounts.length) {
      const prefix = settingPrefix(name);
      return yield* invalid(
        `${prefix}MERCHANT and ${prefix}OLD_MERCHANT name the same account. Clear the ${prefix}OLD_ settings, or set them to the account before it.`,
      );
    }
    connected.push(...accounts);
  }
  return connected;
});

export default defineModule({
  name: "payments",
  options: PaymentsOptions,
  provides: [Payments],
  migrations,
  unfinished,
  permissions: {
    read: {
      label: { en: "View payments", fr: "Consulter les paiements" },
      help: {
        en: "See what each buyer paid for and got back, with their name, email address and phone number, and download the list.",
        fr: "Voir ce que chaque acheteur a payé et ce qui lui a été remboursé, avec son nom, son adresse e-mail et son téléphone, et télécharger la liste.",
      },
    },
    refund: {
      label: { en: "Refund payments", fr: "Rembourser les paiements" },
      help: {
        en: "Issue full or partial refunds, including gift card reversals, deliver a sale again and settle a payment by hand.",
        fr: "Effectuer des remboursements complets ou partiels, y compris sur les cartes cadeaux, relancer la remise d'une vente et régler un paiement à la main.",
      },
      needs: "read",
    },
  },
  layer: () =>
    Layer.effect(
      Payments,
      Effect.gen(function* () {
        const { sales } = openStaff(yield* Database);
        return { sales, stocked: (yield* Jobs).save(Resume, null, { key: "stock" }) };
      }),
    ),
  make: Effect.fnUntraced(function* (options) {
    yield* checkOffers(options);
    const { offers, tax, returnPath, presentation } = options;
    const database = yield* Database;
    const jobs = yield* Jobs;
    const limiter = yield* Limiter;
    const { mode, siteOrigin, publicUrl } = yield* Environment;
    const services = yield* Effect.context();
    const source = (module: string) =>
      Option.getOrNull(Context.getOption(services, QuoteSource(module)));
    const customers = Option.getOrNull(yield* Effect.serviceOption(Customers));
    const passes = Option.getOrNull(yield* Effect.serviceOption(Passes));
    const purchases = Option.getOrNull(yield* Effect.serviceOption(Purchases));
    const grantsAccess = purchases !== null;
    const sold = Object.values(offers);
    purchases?.names(
      Effect.succeed(
        sold.flatMap(({ title, fulfilment }) => {
          if (fulfilment.kind === "access") return [{ resource: fulfilment.resource, title }];
          if (fulfilment.kind === "order") return [];
          return fulfilment.resources.map((resource) => ({ resource, title: resource }));
        }),
      ),
    );
    passes?.sells(
      sold.flatMap(({ title, fulfilment }) =>
        fulfilment.kind === "pass"
          ? [{ plan: fulfilment.plan, title, resources: fulfilment.resources }]
          : [],
      ),
    );
    const completes = new Map([
      ["access", grantsAccess],
      ["subscriptions", passes !== null],
      ["orders", Option.isSome(yield* Effect.serviceOption(Orders))],
    ]);

    const address = new URL(`webhooks/payments/${testMerchant}`, publicUrl).href;
    const test = mode === "simulated" ? openTestMerchant(database, address) : null;
    if (test && presentation === "embedded")
      return yield* invalid('The test merchant needs presentation: "hosted".');
    const accounts = test ? [] : yield* connect(options.providers);
    const providers = test ? [test.provider] : accounts.map(({ adapter }) => adapter);
    const [provider] = providers;
    if (!provider)
      return yield* invalid(
        'Choose who takes payments, such as checkout({ providers: ["stripe"] }), in pakshi.config.ts.',
      );
    const account = (key: Account) =>
      providers.find((item) => item.provider === key.provider && item.merchant === key.merchant);

    const checkouts = openCheckouts(database, jobs);
    const refunds = openRefunds(database, jobs, checkouts, account);
    const payments = openPayments({
      provider,
      account,
      checkouts,
      refunds,
      free: ({ buyer, terms }) => {
        if (terms.source === null) return () => Effect.succeed([]);
        const from = source(terms.source);
        return from && ((closed) => from.release({ buyer, quoteId: terms.quote.id }, closed));
      },
    });
    const checkout = openCheckout({
      checkouts,
      payments,
      source,
      passes,
      returnUrl: new URL(returnPath, siteOrigin).href,
      presentation,
      offers,
      tax,
    });
    const deliver = yield* openDelivery(checkouts, source);
    const resume = Effect.andThen(checkouts.resume, refunds.resume);
    const forget = checkouts.forget(({ buyer, terms }) => {
      if (terms.source === null) return () => [];
      const from = source(terms.source);
      return from && ((deleted) => from.forget({ buyer, quoteId: terms.quote.id }, deleted));
    });
    const staff = openStaff(database);

    const recheck = Effect.fnUntraced(function* (plan: Checkouts["checkAt"], checkoutId: string) {
      yield* database.batch([yield* plan(checkoutId, (yield* Clock.currentTimeMillis) + hour)]);
    });

    /** Whoever is buying, and the customer they buy as. */
    const shopper = Effect.gen(function* () {
      const caller = yield* Caller;
      const user = yield* caller.user;
      if (user) {
        const customerId = customers && (yield* customers.resolve(user.id));
        return { buyer: "user:" + user.id, user, customerId };
      }
      const guest = yield* caller.guest;
      return guest ? { buyer: "guest:" + guest, user: null, customerId: null } : null;
    });

    /** Finds the shopper's own checkout by its purchase key or its quote. */
    const own = (
      run: (key: CheckoutKey) => Effect.Effect<CheckoutStatus | null, Error, InvocationServices>,
    ) =>
      operation(
        Schema.Json,
        Schema.NullOr(CheckoutStatus),
        Effect.fnUntraced(function* (input) {
          const key = decodeRecovery(input);
          const buyer = yield* shopper;
          return buyer && Option.isSome(key)
            ? yield* run({ ...key.value, buyer: buyer.buyer })
            : null;
        }),
      );

    /** Every account at one provider has the same address, so a message goes to each it fits. */
    const webhook = (accounts: readonly PaymentProvider[]): RequestHandler =>
      Effect.fnUntraced(function* (request) {
        const body = yield* Effect.promise(() => request.text());
        const read = yield* Effect.forEach(accounts, (adapter) =>
          Effect.map(
            Effect.tryPromise(() => adapter.verify(body, request.headers)),
            (notice) => ({ adapter, notice }),
          ),
        );
        const genuine = read.filter(({ notice }) => notice !== "forged");
        const [known] = genuine;
        if (!known) return new Response(null, { status: 400 });
        const messages = genuine.flatMap(({ adapter: { provider, merchant }, notice }) =>
          notice === "forged" || notice === "unrelated" ? [] : [{ provider, merchant, notice }],
        );
        // Anyone can send one of these. The checkouts' own checks find a payment that this refuses.
        if (messages.some(({ notice }) => "encrypted" in notice)) {
          const { address } = yield* Caller;
          if (!(yield* limiter.allow("notice:" + address)))
            return new Response(null, { status: 429 });
        }
        for (const message of messages) yield* jobs.send(ReadNotice, message);
        return new Response(known.adapter.acknowledgement ?? null);
      });

    return {
      studio: [
        screen("/payments", {
          label: { en: "Payments", fr: "Paiements" },
          icon: "money",
          permission: ["read", "refund"],
        }),
      ],
      health: staff.health,
      prepare: Effect.fnUntraced(function* ({ live, given }) {
        yield* checkPurchases(database, (name) => completes.get(name) ?? source(name) !== null);
        // A simulated copy of a live site has its payments, but never reaches a real account.
        if (test) return Effect.void;
        yield* checkAccounts(database, providers);
        if (!given) return Effect.void;
        const running = Schema.decodeUnknownOption(PaymentsOptions)(live);
        const working = Option.isSome(running) ? running.value.providers : [];
        yield* tryAccounts(database, accounts, { given, working });
        return Effect.void;
      }),
      site: {
        start: operation(
          Schema.Json,
          CheckoutResult,
          Effect.fnUntraced(function* (request) {
            const buyer = yield* shopper;
            if (!buyer) return { status: "forbidden" } as const;
            const input = decodeStart(request);
            if (Option.isNone(input)) return { status: "invalid" } as const;
            const { recipient, subscriber, ...rest } = input.value;
            const { user, customerId } = buyer;
            if ([recipient, subscriber].some((person) => person && person !== user?.id))
              return { status: "forbidden" } as const;
            return yield* checkout.start({
              ...rest,
              buyer: buyer.buyer,
              customerId,
              account: user && accountContact(user),
              ...(customerId && recipient && { recipientId: customerId }),
              ...(customerId && subscriber && { subscriberId: customerId }),
            });
          }),
        ),
        confirm: operation(
          Schema.Json,
          Confirmation,
          Effect.fnUntraced(function* (request) {
            const buyer = yield* shopper;
            if (!buyer) return { status: "forbidden" } as const;
            const input = decodeConfirm(request);
            if (Option.isNone(input)) return { status: "invalid" } as const;
            const { customerId } = buyer;
            return yield* checkout.confirm({
              ...input.value,
              buyer: buyer.buyer,
              customerId,
              recipientId: grantsAccess ? customerId : null,
            });
          }),
        ),
        status: operation(
          Schema.String,
          Schema.NullOr(CheckoutStatus),
          Effect.fnUntraced(function* (checkoutId) {
            const buyer = yield* shopper;
            return buyer && (yield* payments.status({ checkoutId, buyer: buyer.buyer }));
          }),
        ),
        recover: own(checkout.recover),
        cancel: own(checkout.cancel),
      },
      webhooks: test
        ? {
            [testMerchant]: (request: Request) =>
              test.serve(request, (notice) => payments.receive(test.provider, notice)),
          }
        : Object.fromEntries(
            providers.map(({ provider: name }) => [
              name,
              webhook(providers.filter((adapter) => adapter.provider === name)),
            ]),
          ),
      jobs: [
        handleJob(
          Check,
          ({ payload }) => payments.check(payload.checkoutId),
          // An open checkout must never be left without a next check.
          ({ payload }) => recheck(checkouts.checkAt, payload.checkoutId),
        ),
        handleJob(
          CheckRefunds,
          ({ payload }) => refunds.check(payload.checkoutId),
          ({ payload }) => recheck(refunds.checkAt, payload.checkoutId),
        ),
        handleJob(
          Deliver,
          ({ payload }) => deliver(payload.checkoutId),
          ({ id, payload }) => Effect.asVoid(checkouts.gaveUp(payload.checkoutId, id)),
        ),
        handleJob(ReadNotice, ({ payload }) => payments.readNotice(payload, payload.notice)),
        handleJob(Resume, () => resume),
      ],
      schedules: [
        {
          name: "resume-outstanding-sales",
          cron: "0 * * * *",
          timeZone: "UTC",
          run: () => resume,
        },
        {
          name: "delete-unpaid-checkouts",
          cron: "0 3 * * *",
          timeZone: "UTC",
          run: () => forget,
        },
      ],
      staffHttp: {
        export: staffRequest({
          permission: ["read", "refund"],
          run: (request) =>
            Effect.flatMap(decodePaymentExport(request), (query) =>
              exportPayments(staff.paid, query),
            ),
        }),
      },
      staff: {
        list: staffOperation({
          permission: ["read", "refund"],
          input: PaymentList,
          output: PaymentPage,
          run: staff.list,
        }),
        get: staffOperation({
          permission: ["read", "refund"],
          input: Sale,
          output: Schema.NullOr(PaymentDetail),
          run: ({ checkoutId }) => staff.get(checkoutId, source),
        }),
        reconcile: staffOperation({
          permission: "refund",
          input: Sale,
          output: Reconciliation,
          run: ({ checkoutId }) => payments.reconcile(checkoutId),
        }),
        refund: staffOperation({
          permission: "refund",
          input: RefundInput,
          output: RefundResult,
          run: Effect.fnUntraced(function* (input) {
            yield* personInStudio;
            const problem = yield* staff.reviewRefund(input);
            return problem ? { status: problem } : yield* refunds.refund(input);
          }),
        }),
        settle: staffOperation({
          permission: "refund",
          input: SettleInput,
          output: SettleResult,
          run: (input) =>
            Effect.flatMap(personInStudio, ({ id, email }) => payments.settle(input, email ?? id)),
        }),
        deliver: staffOperation({
          permission: "refund",
          input: Sale,
          output: Schema.Struct({ started: Schema.Boolean }),
          run: ({ checkoutId }) =>
            Effect.map(checkouts.retry(checkoutId), (started) => ({ started })),
        }),
      },
    };
  }),
});
