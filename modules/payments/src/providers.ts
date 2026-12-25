import type { SiteDefinition } from "@repo/definition";
import { Call, Refusal } from "@repo/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import type { ProviderSettings } from "./provider-tools/settings.ts";
import type {
  Amount,
  PaymentProvider,
  ProviderRefused,
  ProviderUnclear,
} from "./provider/index.ts";
import { siteAddress } from "./site.ts";

/** What staff read about a company before anybody has its keys. */
export interface AboutProvider {
  /** Such as "Stripe". */
  readonly title: string;
  /** What the owner has to give to Pakshi. */
  readonly settings: ProviderSettings;
  /** Pakshi tells it itself where to send its notices. */
  readonly learnsAddress: boolean;
}

/** A webhook that Pakshi made at a company, and that is still there. */
export interface LeftWebhook {
  /** Such as "Stripe". */
  readonly provider: string;
  readonly account: string;
  readonly url: string;
}

/** The companies that collect money, by the name that `payments.currencies` gives them. */
export class Providers extends Context.Service<
  Providers,
  {
    /** `null` if Pakshi can't collect money with it. */
    readonly about: (name: string) => AboutProvider | null;
    /** The names of the settings that the owner hasn't given yet. */
    readonly missing: (name: string) => Effect.Effect<readonly string[]>;
    /** Fails if the owner didn't give Pakshi the keys, or if there is no such provider. */
    readonly get: (name: string) => Effect.Effect<PaymentProvider, ProviderUnclear>;
    /**
     * Checks the keys, and tells the company to send its notices to this address if it lets us.
     * A site does this each time a release goes live.
     */
    readonly connect: (
      name: string,
      notices: URL,
    ) => Effect.Effect<void, ProviderRefused | ProviderUnclear | SqlError>;
    /**
     * Takes away what `connect` made, before the site goes. Answers with what stays, because the
     * keys are gone or for another account now, or because the company can't be asked.
     */
    readonly disconnect: Effect.Effect<readonly LeftWebhook[], SqlError>;
  }
>()("@repo/payments/Providers") {}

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

/** The names in `payments.currencies`, each of them once. */
export const providersIn = ({ payments }: SiteDefinition) => [
  ...new Set(Object.values(payments?.currencies ?? {})),
];

/** What staff call it. */
export const providerTitle = (name: string) =>
  Effect.map(Providers, ({ about }) => about(name)?.title ?? name);

/** Where a provider sends its notices to. */
export const noticesTo = (name: string) =>
  Effect.map(siteAddress, (site) => new URL(`/pakshi/webhooks/${name}`, site));

/** Checks the keys of a provider, and tells it where this site wants its notices. */
export const connectProvider = Effect.fnUntraced(function* (name: string) {
  const { connect } = yield* Providers;
  yield* connect(name, yield* noticesTo(name));
});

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

/** How a provider can charge this amount again without the buyer. `null` if it can't. */
export function chargesAlone({ renewals }: PaymentProvider, { minor, currency }: Amount) {
  if (renewals.kind === "by_link") return null;
  const most = renewals.most?.(currency) ?? null;
  if (most !== null && minor > most) return null;
  return { takesHours: renewals.takesHours(currency), savesForNothing: renewals.savesForNothing };
}

/** A site goes online before its owner has the keys. Until then nothing starts and no place is held. */
export const checkKeys = Effect.fnUntraced(function* (currency: string) {
  const name = yield* providerNameFor(currency);
  const missing = yield* (yield* Providers).missing(name);
  if (!missing.length) return;
  const title = yield* providerTitle(name);
  return yield* new Refusal({
    code: "cannot_pay",
    message: `Nobody can pay in ${currency} yet, because Pakshi has no keys for ${title}.`,
    fix: `Set ${missing.join(", ")} with \`pakshi secret set\`. Until then, say on the page that people can't pay yet: refused(error, "cannot_pay").`,
  });
});
