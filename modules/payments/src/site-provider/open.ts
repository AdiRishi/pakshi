import { handlerName, sitePaymentProvider, type SiteDefinition } from "@repo/definition";
import { Call, Settings, Site } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { ProviderUnclear } from "../provider/index.ts";
import type { AboutProvider } from "../providers.ts";
import { siteProvider } from "./site-provider.ts";

/** What staff read about a provider by another author. `null` if the site doesn't bring it. */
export function aboutSiteProvider(site: SiteDefinition, name: string): AboutProvider | null {
  const about = sitePaymentProvider(site, name);
  if (!about) return null;
  return {
    title: about.title,
    // The author wrote them once.
    settings: Object.fromEntries(
      Object.entries(about.secrets).map(([secret, help]) => [secret, { en: help, fr: help }]),
    ),
    wantsAddress: about.notices !== undefined,
    renews: about.renewals !== undefined,
    refunds: about.refunds,
  };
}

/** Opens a provider by another author, whose code runs in the site, with the owner's keys. */
export const openSiteProvider = Effect.fnUntraced(function* (name: string) {
  const unusable = (message: string) => new ProviderUnclear({ message, keyRefused: true });
  const call = yield* Call;
  const about = sitePaymentProvider(call.release.definition, name);
  if (!about) return yield* unusable(`The site has no payment provider "${name}" any more.`);
  const site = yield* Site;
  const { get: setting } = yield* Settings;
  const secrets = yield* Effect.all(
    Object.fromEntries(Object.keys(about.secrets).map((secret) => [secret, setting(secret)])),
  ).pipe(Effect.mapError(({ message }) => unusable(message)));
  const handler = handlerName("provider", `payments.${name}`);
  return siteProvider({
    about,
    secrets,
    run: (input) => Effect.provideService(site.run(handler, input), Call, call),
  });
});
