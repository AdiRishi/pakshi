import { isPaymentCompany, paymentCompanies } from "@repo/definition";
import * as mips from "@repo/mips";
import { inDatabase, pretendBank, pretendProvider } from "@repo/payments/pretend";
import { type PaymentProvider, ProviderUnclear } from "@repo/payments/provider";
import {
  accountOf,
  type ProviderSettings,
  type SettingValues,
} from "@repo/payments/provider-tools";
import { type AboutProvider, Providers } from "@repo/payments/runtime";
import * as razorpay from "@repo/razorpay";
import { Database, Settings } from "@repo/runtime";
import * as stripe from "@repo/stripe";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

const settings = {
  stripe: stripe.settings,
  razorpay: razorpay.settings,
  mips: mips.settings,
};

export const aboutProvider = (name: string): AboutProvider | null =>
  isPaymentCompany(name)
    ? {
        title: paymentCompanies[name].title,
        settings: settings[name],
        learnsAddress: name === "stripe",
      }
    : null;

const unusable = (message: string) => new ProviderUnclear({ message, keyRefused: true });

/** The real companies, with the keys that the owner gave to Pakshi. */
const realProviders = Layer.effect(
  Providers,
  Effect.gen(function* () {
    const { get: setting } = yield* Settings;
    const { sql } = yield* Database;
    const required = (name: string) =>
      Effect.mapError(setting(name), ({ message }) => unusable(message));

    const valuesOf = Effect.fnUntraced(function* <All extends ProviderSettings>(all: All) {
      const values: Partial<Record<keyof All, Redacted.Redacted>> = {};
      for (const name in all) values[name] = yield* required(name);
      // SAFETY: The loop has set every name of these settings, or it has failed.
      return values as SettingValues<All>;
    });

    const openStripe = Effect.gen(function* () {
      const values = yield* valuesOf(settings.stripe);
      const account = accountOf(values.STRIPE_ACCOUNT, values.STRIPE_SECRET_KEY);
      const own = Option.getOrNull(yield* Effect.option(setting("STRIPE_WEBHOOK_SECRET")));
      const [kept] = yield* sql<{ id: string; url: string; secret: string }>`
        SELECT id, url, secret FROM payments_webhooks
        WHERE provider = 'stripe' AND account = ${account}`.pipe(Effect.orDie);
      const webhook = kept ? { ...kept, secret: Redacted.make(kept.secret) } : null;
      // Without one, no notice can be genuine, and Pakshi still asks Stripe by the clock.
      const secret = own ?? webhook?.secret ?? Redacted.make(crypto.randomUUID());
      const provider = stripe.make({ ...values, STRIPE_WEBHOOK_SECRET: secret });
      return { provider, own, webhook, account, key: values.STRIPE_SECRET_KEY };
    });

    /** Fails if the keys can't take it away. */
    const removeWebhook = Effect.fnUntraced(function* (account: string, id: string) {
      const current = yield* openStripe;
      if (current.account !== account) return yield* unusable(`These keys are not for ${account}.`);
      // Stripe also says that a webhook of somebody else isn't there.
      yield* current.provider.check;
      yield* stripe.stopNotices({ id, secretKey: current.key });
      yield* sql`DELETE FROM payments_webhooks WHERE provider = 'stripe' AND id = ${id}`;
    });

    const get = (name: string): Effect.Effect<PaymentProvider, ProviderUnclear> => {
      switch (name) {
        case "stripe":
          return Effect.map(openStripe, ({ provider }) => provider);
        case "razorpay":
          return Effect.map(valuesOf(settings.razorpay), razorpay.make);
        case "mips":
          return Effect.map(valuesOf(settings.mips), mips.make);
        default:
          return Effect.fail(unusable(`There is no payment provider "${name}".`));
      }
    };
    return Providers.of({
      about: aboutProvider,
      missing: (name) =>
        Effect.filter(Object.keys(aboutProvider(name)?.settings ?? {}), (wanted) =>
          Effect.isFailure(setting(wanted)),
        ),
      get,
      connect: Effect.fnUntraced(function* (name, notices) {
        const provider = yield* get(name);
        yield* provider.check;
        if (name !== "stripe") return;
        const { own, webhook, account, key } = yield* openStripe;
        if (own) return;
        const made = yield* stripe.sendNoticesTo({ url: notices.href, secretKey: key, webhook });
        yield* sql`INSERT INTO payments_webhooks (provider, account, id, url, secret)
          VALUES ('stripe', ${account}, ${made.id}, ${made.url}, ${Redacted.value(made.secret)})
          ON CONFLICT (provider, account) DO UPDATE
          SET id = excluded.id, url = excluded.url, secret = excluded.secret`;
      }),
      disconnect: Effect.gen(function* () {
        const webhooks = yield* sql<{ id: string; account: string; url: string }>`
          SELECT id, account, url FROM payments_webhooks WHERE provider = 'stripe'`;
        const left = yield* Effect.forEach(webhooks, ({ id, account, url }) =>
          removeWebhook(account, id).pipe(
            Effect.as([]),
            Effect.catchTag(["ProviderRefused", "ProviderUnclear"], () =>
              Effect.succeed([{ provider: paymentCompanies.stripe.title, account, url }]),
            ),
          ),
        );
        return left.flat();
      }),
    });
  }),
);

/** Pretends to be every company, on a developer's computer and in tests. */
const pretendProviders = Layer.effect(
  Providers,
  Effect.map(inDatabase, (store) => {
    const bank = pretendBank(store);
    const automatic = pretendProvider({ bank });
    // Like mIPS, which can't send money back.
    const byLink = { ...pretendProvider({ bank, byLink: true }), refunds: false };
    return Providers.of({
      about: aboutProvider,
      missing: () => Effect.succeed([]),
      get: (name) =>
        Effect.succeed({
          ...(name === "mips" ? byLink : automatic),
          name: aboutProvider(name)?.title ?? name,
        }),
      connect: () => Effect.void,
      disconnect: Effect.succeed([]),
    });
  }),
);

export const providers = (isSimulated: boolean) => (isSimulated ? pretendProviders : realProviders);
