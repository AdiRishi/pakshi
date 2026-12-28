import { sitePaymentProvider } from "@repo/definition";
import { handlerName } from "@repo/definition/wire";
import { Call, Settings, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { accountNamed, hashedAccount } from "../provider-tools/account.ts";
import { ProviderUnclear } from "../provider/index.ts";
import { type FindProvider, noticesTo } from "../providers.ts";
import { chargingOf, leastOf, siteProvider } from "./site-provider.ts";

/** What staff read about a provider by another author. `null` if the site doesn't bring it. */
export const findSiteProvider: FindProvider = (site, name) => {
  const about = sitePaymentProvider(site, name);
  if (!about) return null;
  const { renewals } = about;
  return {
    title: about.title,
    settings: about.secrets,
    wantsAddress: about.notices !== undefined,
    renewals: renewals ? "automatic" : "by_link",
    ...(renewals && { charging: chargingOf(renewals) }),
    least: leastOf(about),
    refunds: about.refunds,
  };
};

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
  const valueOf = (secret: string | undefined) =>
    Redacted.value(secrets[secret ?? ""] ?? Redacted.make("")).trim();
  const { account, testKeys } = about;
  const handler = handlerName("provider", `payments.${name}`);
  return siteProvider({
    about,
    account: accountNamed(
      hashedAccount(valueOf(account)),
      testKeys !== undefined && valueOf(testKeys.secret).startsWith(testKeys.begins),
    ),
    noticesUrl: (yield* noticesTo(name)).href,
    secrets,
    run: (input) => Effect.provideService(site.run(handler, input), Call, call),
  });
});
