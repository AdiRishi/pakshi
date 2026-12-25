import { wireMoney, type WireMoney } from "@repo/definition/wire";
import { Call, Database, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { findCodes } from "../cart/code.ts";
import { listDeliveries } from "../checkout/deliveries.ts";
import type { StaffInput, StaffOutput } from "../contract/staff.ts";
import { older, pageOf, pageSize } from "../finding/pages.ts";
import { nameOfCode, whyNotNow } from "../rules/codes.ts";
import { shopOfSite } from "../site.ts";

/** An amount in the currency of the shop, which is the only one that anything costs here. */
const minorOf = Effect.fnUntraced(function* ({ $money: [minor, currency] }: WireMoney) {
  const shop = yield* shopOfSite;
  if (currency === shop.currency && minor >= 0) return minor;
  return yield* staffRefusal("invalid", {
    en: `Write an amount in ${shop.currency}, and none below zero.`,
    fr: `Indiquez un montant en ${shop.currency}, pas en dessous de zéro.`,
  });
});
const maybeMinor = (amount: WireMoney | null) =>
  amount === null ? Effect.succeed(null) : minorOf(amount);

export const showDeliveries = Effect.fnUntraced(function* () {
  const { currency } = yield* shopOfSite;
  const money = (minor: number) => wireMoney(minor, currency);
  return (yield* listDeliveries(currency)).map(
    ({ id, name, help, countries, collects, price, free_from: freeFrom }) => ({
      id,
      name,
      help,
      countries,
      collects,
      price: money(price),
      freeFrom: freeFrom === null ? null : money(freeFrom),
    }),
  );
});

export const saveDelivery = Effect.fnUntraced(function* (input: StaffInput<"shop.save_delivery">) {
  const { sql } = yield* Database;
  const { currency, deliverTo } = yield* shopOfSite;
  const [first] = (yield* Call).release.definition.languages;
  if (!input.name[first]?.trim())
    return yield* staffRefusal("invalid", {
      en: "Give it a name that buyers understand.",
      fr: "Donnez-lui un nom que les acheteurs comprennent.",
    });
  const elsewhere = input.countries.find((country) => !deliverTo.includes(country));
  if (elsewhere !== undefined || input.collects === input.countries.length > 0)
    return yield* staffRefusal("invalid", {
      en: "Choose at least one of the countries that the shop delivers to.",
      fr: "Choisissez au moins un des pays où la boutique livre.",
    });
  const row = {
    name: JSON.stringify(input.name),
    help: JSON.stringify(input.help),
    countries: JSON.stringify(input.countries),
    collects: Number(input.collects),
    currency,
    price: yield* minorOf(input.price),
    free_from: yield* maybeMinor(input.freeFrom),
  };
  yield* sql`INSERT INTO shop_deliveries ${sql.insert({ id: input.id, ...row })}
    ON CONFLICT (id) DO UPDATE SET ${sql.update(row)}`;
  return null;
});

export const deleteDelivery = Effect.fnUntraced(function* ({
  id,
}: StaffInput<"shop.delete_delivery">) {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM shop_deliveries WHERE id = ${id}`;
  return null;
});

export const listCodes = Effect.fnUntraced(function* ({
  search,
  cursor,
}: StaffInput<"shop.codes">) {
  const { sql } = yield* Database;
  const { currency } = yield* shopOfSite;
  const start = nameOfCode(search);
  const rows = yield* findCodes(sql`currency = ${currency}
      AND ${start ? sql`code >= ${start} AND code <= ${`${start}\u{10FFFF}`}` : sql`1`} AND ${older(sql, cursor, { time: "created_at", id: "code" })}
    ORDER BY created_at DESC, code DESC LIMIT ${pageSize + 1}`);
  const { items, nextCursor } = pageOf(rows, ({ createdAt, code }) => [createdAt, code]);
  const now = yield* Clock.currentTimeMillis;
  return {
    items: items.map((one) => {
      const { code, takes, least, from, until, most, used } = one;
      return {
        code,
        takes: "amount" in takes ? { amount: wireMoney(takes.amount, currency) } : takes,
        least: least > 0 ? wireMoney(least, currency) : null,
        from,
        until,
        most,
        used,
        standing: whyNotNow(one, now)?.is ?? "works",
      };
    }),
    nextCursor,
  } satisfies StaffOutput<"shop.codes">;
});

export const saveCode = Effect.fnUntraced(function* (input: StaffInput<"shop.save_code">) {
  const { sql } = yield* Database;
  const { currency } = yield* shopOfSite;
  const { takes, least, from, until, most, isNew } = input;
  const code = nameOfCode(input.code);
  const row = {
    currency,
    percent: "percent" in takes ? takes.percent : null,
    amount: "amount" in takes ? yield* minorOf(takes.amount) : null,
    least: (yield* maybeMinor(least)) ?? 0,
    starts: from,
    ends: until,
    most,
  };
  if (!isNew) {
    const known = yield* sql`UPDATE shop_codes SET ${sql.update(row)} WHERE code = ${code}
      RETURNING code`;
    if (known.length) return null;
    return yield* staffRefusal("not_found", {
      en: "This code isn't there any more. Somebody has deleted it.",
      fr: "Ce code n'existe plus. Quelqu'un l'a supprimé.",
    });
  }
  const added = yield* sql`INSERT INTO shop_codes ${sql.insert({
    code,
    ...row,
    created_at: yield* Clock.currentTimeMillis,
  })} ON CONFLICT (code) DO NOTHING RETURNING code`;
  if (!added.length)
    return yield* staffRefusal("duplicate", {
      en: "There is a code with this name already.",
      fr: "Il y a déjà un code avec ce nom.",
    });
  return null;
});

export const deleteCode = Effect.fnUntraced(function* ({ code }: StaffInput<"shop.delete_code">) {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM shop_codes WHERE code = ${code}`;
  return null;
});
