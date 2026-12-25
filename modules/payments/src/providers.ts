import { Call, Refusal, Site } from "@repo/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import type {
  Amount,
  PaymentProvider,
  ProviderRefused,
  ProviderUnclear,
} from "./provider/index.ts";

/** The companies that collect money, by the name that `payments.currencies` gives them. */
export class Providers extends Context.Service<
  Providers,
  {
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
  }
>()("@repo/payments/Providers") {}

/** Where the site is, such as "https://millstreet.example". Its payment pages are there too. */
export const siteAddress = Effect.map(Site, ({ address }) => new URL(address));

/** Checks the keys of a provider, and tells it where this site wants its notices. */
export const connectProvider = Effect.fnUntraced(function* (name: string) {
  const { connect } = yield* Providers;
  yield* connect(name, new URL(`/pakshi/webhooks/${name}`, yield* siteAddress));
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
