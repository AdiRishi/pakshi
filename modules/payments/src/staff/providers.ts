import { write } from "@repo/definition/texts";
import { wireMoney } from "@repo/definition/wire";
import { Call, mayDo, rowsOf, staffReader } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import { isTestAccount, pretendAccount } from "../provider-tools/account.ts";
import { noticesTo, Providers, providersIn, takesCurrency, whoRenews } from "../providers.ts";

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
  const named = Object.entries(payments?.currencies ?? {}).flatMap(([currency, by]) =>
    by === name ? [currency] : [],
  );
  const currencies = yield* Effect.filter(named, (currency) => takesCurrency(name, currency));
  return {
    title,
    currencies,
    untaken: named.filter((currency) => !currencies.includes(currency)),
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

/** What a company can do for this site, also before anybody has its keys. */
export const listMethods = Effect.gen(function* () {
  const { payments } = (yield* Call).release.definition;
  const all = yield* Effect.forEach(Object.entries(payments?.currencies ?? {}), describeMethod);
  return all.flat();
});

const describeMethod = Effect.fnUntraced(function* ([currency, name]: readonly [string, string]) {
  const about = yield* (yield* Providers).about(name);
  if (!about) return [];
  const { title: provider, refunds } = about;
  const renewals = whoRenews(about, currency);
  const money = (minorUnits: number) => wireMoney(minorUnits, currency);
  return [
    {
      currency,
      provider,
      least: money(about.least(currency)),
      renewals:
        renewals.by === "pakshi"
          ? { ...renewals, most: renewals.most === null ? null : money(renewals.most) }
          : renewals,
      refunds,
      lastPaidAt: yield* lastPaid(name, currency),
    },
  ];
});

const readLast = rowsOf(Schema.Struct({ at: Schema.NullOr(Schema.Int) }));

/** Money that came with other keys, such as those for tests, says nothing about the present ones. */
const lastPaid = Effect.fnUntraced(function* (name: string, currency: string) {
  const provider = yield* Effect.option((yield* Providers).get(name));
  if (Option.isNone(provider)) return null;
  const { sql } = yield* Books;
  const [last] = yield* readLast(sql`SELECT max(paid_at) AS at FROM payments_attempts
    WHERE state = 'paid' AND amount > 0 AND provider = ${name}
      AND account = ${provider.value.account} AND currency = ${currency}`);
  return last?.at ?? null;
});
