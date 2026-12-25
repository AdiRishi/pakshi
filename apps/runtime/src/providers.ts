import { isPaymentCompany, paymentCompanies } from "@repo/definition";
import * as mips from "@repo/mips";
import { Providers } from "@repo/payments";
import { inDatabase, pretendBank, pretendProvider } from "@repo/payments/pretend";
import { type PaymentProvider, ProviderUnclear } from "@repo/payments/provider";
import type { ProviderSettings, SettingValues } from "@repo/payments/provider-tools";
import type { AboutProvider } from "@repo/payments/runtime";
import * as razorpay from "@repo/razorpay";
import { Settings } from "@repo/runtime";
import * as stripe from "@repo/stripe";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";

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
      const own = yield* Effect.option(setting("STRIPE_WEBHOOK_SECRET"));
      return stripe.make({ ...values, STRIPE_WEBHOOK_SECRET: Option.getOrNull(own) });
    });

    const get = (name: string): Effect.Effect<PaymentProvider, ProviderUnclear> => {
      switch (name) {
        case "stripe":
          return openStripe;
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
    });
  }),
);

export const providers = (isSimulated: boolean) => (isSimulated ? pretendProviders : realProviders);
