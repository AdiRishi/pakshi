import * as mips from "@repo/mips";
import { inDatabase, pretendBank, pretendProvider } from "@repo/payments/pretend";
import { type PaymentProvider, ProviderUnclear } from "@repo/payments/provider";
import {
  accountOf,
  type ProviderSettings,
  type SettingValues,
} from "@repo/payments/provider-tools";
import { Providers, type AboutProvider } from "@repo/payments/runtime";
import * as razorpay from "@repo/razorpay";
import { Database, Settings } from "@repo/runtime";
import * as stripe from "@repo/stripe";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

/** Pakshi makes the webhook itself when a release goes live, and keeps its secret. */
const { STRIPE_WEBHOOK_SECRET: _, ...stripeSettings } = stripe.settings;

export function aboutProvider(name: string): AboutProvider | null {
  switch (name) {
    case "stripe":
      return { title: "Stripe", settings: stripeSettings, learnsAddress: true };
    case "razorpay":
      return { title: "Razorpay", settings: razorpay.settings, learnsAddress: false };
    case "mips":
      return { title: "mIPS", settings: mips.settings, learnsAddress: false };
    default:
      return null;
  }
}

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

    /** The one that the owner gave, or else the one that Stripe gave when the site was deployed. */
    const stripeSecret = Effect.fnUntraced(function* (account: string) {
      const own = yield* Effect.option(setting("STRIPE_WEBHOOK_SECRET"));
      if (own._tag === "Some") return { own: true, secret: own.value };
      const [kept] = yield* sql<{ secret: string }>`SELECT secret FROM payments_webhooks
        WHERE provider = 'stripe' AND account = ${account}`.pipe(Effect.orDie);
      return { own: false, secret: kept ? Redacted.make(kept.secret) : null };
    });
    const openStripe = Effect.gen(function* () {
      const values = yield* valuesOf(stripeSettings);
      const account = accountOf(values.STRIPE_ACCOUNT, values.STRIPE_SECRET_KEY);
      const { own, secret } = yield* stripeSecret(account);
      // Without it, no notice can be genuine, and Pakshi still asks Stripe by the clock.
      const known = secret ?? Redacted.make(crypto.randomUUID());
      const provider = stripe.make({ ...values, STRIPE_WEBHOOK_SECRET: known });
      return { provider, own, secret, account, key: values.STRIPE_SECRET_KEY };
    });

    const get = (name: string): Effect.Effect<PaymentProvider, ProviderUnclear> => {
      switch (name) {
        case "stripe":
          return Effect.map(openStripe, ({ provider }) => provider);
        case "razorpay":
          return Effect.map(valuesOf(razorpay.settings), razorpay.make);
        case "mips":
          return Effect.map(valuesOf(mips.settings), mips.make);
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
        const { own, secret, account, key } = yield* openStripe;
        if (own) return;
        const made = yield* stripe.sendNoticesTo({ url: notices.href, secretKey: key, secret });
        yield* sql`INSERT INTO payments_webhooks (provider, account, secret)
          VALUES ('stripe', ${account}, ${Redacted.value(made)})
          ON CONFLICT (provider, account) DO UPDATE SET secret = excluded.secret`;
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
    });
  }),
);

export const providers = (isSimulated: boolean) => (isSimulated ? pretendProviders : realProviders);
