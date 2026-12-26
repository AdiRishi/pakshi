import { write } from "@repo/definition/texts";
import { Call, mayDo, staffReader } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { isTestAccount, pretendAccount } from "../provider-tools/account.ts";
import { noticesTo, Providers, providersIn } from "../providers.ts";

/**
 * What staff can't see otherwise: whether anybody can pay, and what is missing for it. The keys and
 * what the bank says about them are only for whoever has the settings.
 */
export const listProviders = Effect.gen(function* () {
  const { release, staff } = yield* Call;
  const all = yield* Effect.forEach(providersIn(release.definition), describe, { concurrency: 3 });
  if (mayDo(staff, "settings.edit")) return all;
  return all.map((one) => ({ ...one, missing: [], said: null, noticesTo: null }));
});

const describe = Effect.fnUntraced(function* (name: string) {
  const { about, missing } = yield* Providers;
  const { payments } = (yield* Call).release.definition;
  const theirs = yield* staffReader;
  const { title = name, settings = {}, wantsAddress = false } = (yield* about(name)) ?? {};
  const names = yield* missing(name);
  return {
    title,
    currencies: Object.entries(payments?.currencies ?? {}).flatMap(([currency, by]) =>
      by === name ? [currency] : [],
    ),
    missing: names.map((setting) => ({
      name: setting,
      help: write(settings[setting] ?? "", theirs),
    })),
    noticesTo: wantsAddress ? (yield* noticesTo(name)).href : null,
    ...(names.length ? { state: "missing" as const, said: null } : yield* check(name)),
  };
});

const check = (name: string) =>
  Effect.gen(function* () {
    const provider = yield* (yield* Providers).get(name);
    yield* provider.check;
    if (provider.account === pretendAccount) return { state: "pretend", said: null } as const;
    return { state: isTestAccount(provider.account) ? "test" : "ready", said: null } as const;
  }).pipe(
    Effect.catchTags({
      ProviderRefused: ({ message }) =>
        Effect.succeed({ state: "refused", said: message } as const),
      ProviderUnclear: ({ message, keyRefused }) =>
        Effect.succeed({ state: keyRefused ? "refused" : "unclear", said: message } as const),
    }),
  );
