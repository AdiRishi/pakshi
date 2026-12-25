import { Call, Refusal } from "@repo/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import type {
  Amount,
  PaymentProvider,
  ProviderRefused,
  ProviderUnclear,
} from "./provider/index.ts";
import { siteAddress } from "./site.ts";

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
