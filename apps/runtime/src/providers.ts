import { isPaymentCompany, paymentCompanies, type SiteDefinition } from "@repo/definition";
import * as mips from "@repo/mips";
import { Providers } from "@repo/payments";
import { inDatabase, pretendBank, pretendProvider } from "@repo/payments/pretend";
import { type PaymentProvider, ProviderUnclear } from "@repo/payments/provider";
import type { ProviderSettings, SettingValues } from "@repo/payments/provider-tools";
import { type AboutProvider, aboutSiteProvider, openSiteProvider } from "@repo/payments/runtime";
import * as razorpay from "@repo/razorpay";
import { Call, Settings, type Site } from "@repo/runtime";
import * as stripe from "@repo/stripe";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";

const own = {
  stripe: { settings: stripe.settings, wantsAddress: false, renews: true, refunds: true },
  razorpay: { settings: razorpay.settings, wantsAddress: true, renews: true, refunds: true },
  mips: { settings: mips.settings, wantsAddress: true, renews: false, refunds: false },
};

export const aboutProvider = (site: SiteDefinition, name: string): AboutProvider | null =>
  isPaymentCompany(name)
    ? { title: paymentCompanies[name].title, ...own[name] }
    : aboutSiteProvider(site, name);

/** The real companies, with the keys that the owner gave to Pakshi. */
const realProviders = Layer.effect(
  Providers,
  Effect.gen(function* () {
    const { get: setting } = yield* Settings;
    const services = yield* Effect.context<Settings | Site>();
    const required = (name: string) =>
      Effect.mapError(
        setting(name),
        ({ message }) => new ProviderUnclear({ message, keyRefused: true }),
      );

    const valuesOf = Effect.fnUntraced(function* <All extends ProviderSettings>(all: All) {
      const values: Partial<Record<keyof All, Redacted.Redacted>> = {};
      for (const name in all) values[name] = yield* required(name);
      // SAFETY: The loop has set every name of these settings, or it has failed.
      return values as SettingValues<All>;
    });

    const openStripe = Effect.gen(function* () {
      const values = yield* valuesOf(own.stripe.settings);
      const secret = yield* Effect.option(setting("STRIPE_WEBHOOK_SECRET"));
      return stripe.make({ ...values, STRIPE_WEBHOOK_SECRET: Option.getOrNull(secret) });
    });

    const get = (name: string): Effect.Effect<PaymentProvider, ProviderUnclear, Call> => {
      switch (name) {
        case "stripe":
          return openStripe;
        case "razorpay":
          return Effect.map(valuesOf(own.razorpay.settings), razorpay.make);
        case "mips":
          return Effect.map(valuesOf(own.mips.settings), mips.make);
        default:
          return Effect.provideContext(openSiteProvider(name), services);
      }
    };
    return Providers.of({
      about: aboutProvider,
      missing: Effect.fnUntraced(function* (name) {
        const about = aboutProvider((yield* Call).release.definition, name);
        return yield* Effect.filter(Object.keys(about?.settings ?? {}), (wanted) =>
          Effect.isFailure(setting(wanted)),
        );
      }),
      get,
    });
  }),
);

/** Pretends to be every company, on a developer's computer and in tests. */
const pretendProviders = Layer.effect(
  Providers,
  Effect.map(inDatabase, (store) => {
    const bank = pretendBank(store);
    return Providers.of({
      about: aboutProvider,
      missing: () => Effect.succeed([]),
      get: Effect.fnUntraced(function* (name) {
        const about = aboutProvider((yield* Call).release.definition, name);
        const { title = name, renews = false, refunds = false } = about ?? {};
        return { ...pretendProvider({ bank, byLink: !renews }), name: title, refunds };
      }),
    });
  }),
);

export const providers = (isSimulated: boolean) => (isSimulated ? pretendProviders : realProviders);
