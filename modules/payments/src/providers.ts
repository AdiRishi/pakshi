import type { SiteDefinition } from "@repo/definition";
import { Call, Refusal } from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { moneyText } from "./money-text.ts";
import { hashedAccount } from "./provider-tools/account.ts";
import type { ProviderSettings } from "./provider-tools/settings.ts";
import {
  type Amount,
  type PaymentProvider,
  ProviderUnclear,
  type Refund,
} from "./provider/index.ts";
import { siteAddress } from "./site.ts";

type AutomaticRenewals = Extract<PaymentProvider["renewals"], { kind: "automatic" }>;

/** What staff read about a company before anybody has its keys. */
export interface AboutProvider {
  /** Such as "Stripe". */
  readonly title: string;
  /** What the owner has to give to Pakshi. */
  readonly settings: ProviderSettings;
  /** The owner has to tell it where to send its notices. */
  readonly wantsAddress: boolean;
  /** Whether it can charge a card again without the buyer. */
  readonly renewals: PaymentProvider["renewals"]["kind"];
  /** How it charges later without the buyer, for the simulator to do the same. */
  readonly charging?: Omit<AutomaticRenewals, "kind" | "allowsCharge">;
  /** Which amounts it renews by its own schedule, and on which calendar. */
  readonly schedules?: {
    readonly allows: (amount: Amount) => boolean;
    readonly timeZone: string;
  };
  /** Less than this can't be charged. */
  readonly least: PaymentProvider["least"];
  /** Whether Pakshi can give money back with it. If not, staff do it by hand. */
  readonly refunds: boolean;
}

/**
 * The companies that collect money, by the name that `payments.currencies` gives them. The code of one
 * by another author is in the site of the release that asks.
 *
 * @effect-expect-leaking Call
 */
export class Providers extends Context.Service<
  Providers,
  {
    /** `null` if Pakshi can't collect money with it. */
    readonly about: (name: string) => Effect.Effect<AboutProvider | null, never, Call>;
    /** The names of the settings that the owner hasn't given yet. */
    readonly missing: (name: string) => Effect.Effect<readonly string[], never, Call>;
    /** Fails if the owner didn't give Pakshi the keys, or if there is no such provider. */
    readonly get: (name: string) => Effect.Effect<PaymentProvider, ProviderUnclear, Call>;
  }
>()("@repo/payments/Providers") {}

export const traceProvider = (provider: string, account: string) =>
  Effect.annotateCurrentSpan({ provider, account: hashedAccount(account) });

/** The same, for work that needs a provider many times. Reading its keys costs a query. */
export const eachProviderOnce = Effect.map(Providers, (all) => {
  const known = new Map<string, PaymentProvider>();
  return Providers.of({
    ...all,
    get: (name) => {
      const provider = known.get(name);
      return provider
        ? Effect.succeed(provider)
        : Effect.tap(all.get(name), (found) => Effect.sync(() => known.set(name, found)));
    },
  });
});

/** The provider answered, but only this payment needs another comparison. */
export class RefundCurrencyMismatch extends ProviderUnclear {}

export const refundCurrencyError = (provider: string, currency: string, amount: Amount) =>
  amount.currency === currency
    ? null
    : new RefundCurrencyMismatch({
        message: `${provider} reported ${moneyText(amount, "en")} back on a payment in ${currency}.`,
        keyRefused: false,
      });

/** A partial list could make a refund look unsent or a dispute resolved. */
export const readTakenBack = Effect.fnUntraced(function* (
  provider: PaymentProvider,
  payment: string,
  currency: string,
) {
  const all = yield* provider.takenBack(payment);
  for (const { amount } of all) {
    const error = refundCurrencyError(provider.name, currency, amount);
    if (error) return yield* error;
  }
  return all;
});

export const lookRefund = Effect.fnUntraced(function* (provider: PaymentProvider, asked: Refund) {
  const standing = yield* provider.lookRefund(asked);
  if (standing?.state === "done") {
    const error = refundCurrencyError(provider.name, asked.amount.currency, standing.amount);
    if (error) return yield* error;
  }
  return standing;
});

/** The names in `payments.currencies`, each of them once. */
export const providersIn = ({ payments }: SiteDefinition) => [
  ...new Set(Object.values(payments?.currencies ?? {})),
];

/** Knows a provider before anybody has its keys. `null` if a site can't collect money with it. */
export type FindProvider = (site: SiteDefinition, name: string) => AboutProvider | null;

/** `Providers.about`, for the release that asks. */
export const aboutWith = (find: FindProvider) => (name: string) =>
  Effect.map(Call, ({ release }) => find(release.definition, name));

/** What staff call it. */
export const providerTitle = (name: string) =>
  Effect.flatMap(Providers, ({ about }) =>
    Effect.map(about(name), (found) => found?.title ?? name),
  );

/** Where a provider sends its notices to. */
export const noticesTo = (name: string) =>
  Effect.map(siteAddress, (site) => new URL(`/pakshi/webhooks/${name}`, site));

/** The name of the provider for a currency, in the release that asks. */
export const providerNameFor = Effect.fnUntraced(function* (currency: string) {
  const { definition } = (yield* Call).release;
  if (!definition.payments)
    return yield* new Refusal({
      code: "invalid",
      message: "This site doesn't take payments.",
      fix: 'Add payments: { currencies: { GBP: "stripe" } } to defineSite in src/site.ts.',
    });
  const name = definition.payments.currencies[currency];
  if (name !== undefined) return name;
  return yield* new Refusal({
    code: "invalid",
    message: `This site doesn't take ${currency}, only ${Object.keys(definition.payments.currencies).join(", ")}.`,
    fix: `Add ${currency} to payments.currencies in src/site.ts, with who collects it.`,
  });
});

function automaticTerms({ renewals }: PaymentProvider, currency: string) {
  if (renewals.kind === "by_link") return null;
  return {
    allowsCharge: renewals.allowsCharge,
    mandateMethods: renewals.mandateMethods,
    mandateYears: renewals.mandateYears,
    most: renewals.most?.(currency) ?? null,
    takesHours: renewals.takesHours(currency),
    savesForNothing: renewals.savesForNothing,
  };
}

/** How a provider can charge this amount again without the buyer. `null` if it can't. */
export function chargesAlone(provider: PaymentProvider, { minorUnits, currency }: Amount) {
  const terms = automaticTerms(provider, currency);
  return terms && (terms.most === null || minorUnits <= terms.most) ? terms : null;
}

/** Who takes the money for each renewal in a currency, as far as the company goes. */
export function whoRenews(about: AboutProvider, currency: string) {
  const { renewals, charging, schedules, least } = about;
  if (renewals === "by_link") return { by: "buyer" } as const;
  const savesForNothing = charging?.savesForNothing ?? false;
  if (schedules?.allows({ minorUnits: least(currency), currency }))
    return { by: "provider", savesForNothing } as const;
  const most = charging?.most?.(currency) ?? null;
  if (most === 0) return { by: "buyer" } as const;
  return { by: "pakshi", savesForNothing, most, methods: charging?.mandateMethods ?? [] } as const;
}

/** Missing keys alone cannot turn an automatic agreement into a request for payment. */
export const automaticRenewals = Effect.fnUntraced(function* (name: string, currency: string) {
  const { get, about } = yield* Providers;
  const current = yield* Effect.result(get(name));
  if (current._tag === "Failure") {
    if ((yield* about(name))?.renewals === "by_link") return null;
    return { account: null, most: null, error: current.failure };
  }
  const terms = automaticTerms(current.success, currency);
  return terms && { account: current.success.account, ...terms };
});

/** Whether the owner's account takes a currency. Without its keys nobody knows, and `missing` says so. */
export const takesCurrency = Effect.fnUntraced(function* (name: string, currency: string) {
  const provider = yield* Effect.option((yield* Providers).get(name));
  return Option.isNone(provider) || (provider.value.takes?.(currency) ?? true);
});

/**
 * A site goes online before its owner has the keys, or with a currency that their account doesn't take.
 * Until then nothing starts and no place is held.
 */
export const checkKeys = Effect.fnUntraced(function* (currency: string) {
  const name = yield* providerNameFor(currency);
  const missing = yield* (yield* Providers).missing(name);
  const title = yield* providerTitle(name);
  if (!missing.length) {
    if (yield* takesCurrency(name, currency)) return;
    return yield* new Refusal({
      code: "cannot_pay",
      message: `Nobody can pay online in ${currency}, because the settings for ${title} don't include it.`,
      fix: `If the owner's account takes ${currency}, add it to the settings of ${title} with \`npx pakshi secret set\`. Otherwise take it out of payments.currencies in src/site.ts, or give it to another provider.`,
    });
  }
  return yield* new Refusal({
    code: "cannot_pay",
    message: `Nobody can pay online in ${currency} yet, because Pakshi has no keys for ${title}.`,
    fix: `Set ${missing.join(", ")} with \`npx pakshi secret set\`. Until then, say on the page that people can't pay yet: refused(error, "cannot_pay").`,
  });
});
