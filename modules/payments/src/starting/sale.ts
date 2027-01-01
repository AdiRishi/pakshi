import { readPublished } from "@repo/data";
import { isPrivate } from "@repo/definition";
import { WireMoney } from "@repo/definition/schema";
import { epochMillis } from "@repo/definition/time";
import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Call, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { recordFor, type Payment } from "../books/rows.ts";
import type { OneRecord, payments } from "../contract/index.ts";
import { opensOf } from "../rules/opens.ts";
import type { Sale } from "../rules/purchase.ts";
import type { RecordName } from "../rules/taking-over.ts";
import { siteTax } from "../site.ts";

export const invalid = (message: string, fix?: string) =>
  new Refusal({ code: "invalid", message, ...(fix !== undefined && { fix }) });

export function nameOf(record: OneRecord): RecordName {
  const [entry = ["", ""]] = Object.entries(record);
  return { collection: entry[0], id: entry[1] };
}

const hasEmptyList = (lists: { readonly [collection: string]: string | readonly unknown[] }) => {
  const all = Object.values(lists);
  return !all.length || all.some((list) => !list.length);
};

const isMoney = Schema.is(WireMoney);

const amountOf = Effect.fnUntraced(function* (amount: InputOf<typeof payments, "start">["amount"]) {
  if ("$money" in amount) return amount;
  const { entry, field, language, currency, quantity } = amount;
  const { collection, id } = nameOf(entry);
  const { definition } = (yield* Call).release;
  const found = definition.collections[collection];
  if (found?.made !== "content" && found?.made !== "single")
    return yield* invalid(`A price needs a published entry. Check "${collection}" in data.`);
  const prices = Object.entries(found.fields).flatMap(([name, { kind }]) =>
    kind === "money" || kind === "amount" || kind === "price" ? [name] : [],
  );
  if (!prices.length)
    return yield* invalid(`${collection} has no price. Add field.price or field.money.`);
  const name = field ?? (prices.length === 1 ? prices[0] : undefined);
  if (!name || !prices.includes(name))
    return yield* invalid(
      `Name a price field of ${collection}.`,
      `Choose field from ${prices.join(", ")}.`,
    );
  const chosen = found.fields[name];
  const entries = yield* readPublished({
    collection,
    ids: [id],
    language,
    currency,
    withPrivate: !!chosen && isPrivate(chosen),
    needs: (key) => key === name,
  });
  const price = entries[id]?.[name];
  if (!isMoney(price))
    return yield* new Refusal({
      code: "not_found",
      message: `There is no available price for this entry of ${collection}.`,
      collection,
    });
  const [unit, code] = price.$money;
  const total = unit * quantity;
  if (!Number.isSafeInteger(total)) return yield* invalid("The total is too large.");
  return wireMoney(total, code);
});

/** Checks what the site wants to sell, and writes it in one form. */
export const readSale = Effect.fnUntraced(function* (input: InputOf<typeof payments, "start">) {
  const { title, taxCode, amount, creates, opens, until, every, times, first, once } = input;
  const { definition } = (yield* Call).release;
  const [minorUnits, currency] = (yield* amountOf(amount)).$money;
  if (minorUnits < 0) return yield* invalid("An amount can't be below zero.");
  if (every !== null && minorUnits === 0)
    return yield* invalid("A payment that comes back needs an amount above zero.");
  if (first && every === null)
    return yield* invalid(
      "first is the price of the first period, so it needs every.",
      'Pass every, as in every: "month", or leave first out.',
    );
  if (first && (first.$money[1] !== currency || first.$money[0] < 0))
    return yield* invalid(`first is an amount in ${currency}, as amount is, and zero at least.`);
  if (times !== null && (every === null || times < 2))
    return yield* invalid(
      "times is the number of payments that make up the whole price, so it needs every and is 2 or more.",
      'Pass both, as in every: "month" and times: 3.',
    );
  if (creates && hasEmptyList(creates))
    return yield* invalid("creates has an empty list.", "Leave creates out, or name a record.");
  if (opens && hasEmptyList(opens))
    return yield* invalid("opens has an empty list.", "Leave opens out, or name what it opens.");
  if (opens && !definition.accounts)
    return yield* invalid(
      "A sale can only open something for an account.",
      'Add accounts: { join: "anyone" } to defineSite in src/site.ts.',
    );
  const unknown = Object.keys(opens ?? {}).find((name) => !(name in definition.collections));
  if (unknown !== undefined)
    return yield* invalid(`opens names "${unknown}", which isn't in data.`);
  if (until && (!opens || every !== null))
    return yield* invalid("until says when access ends, so it needs opens and no every.");
  const isBill = every === null || times !== null;
  if (input.for && (creates || isBill !== (once !== null)))
    return yield* invalid(
      "A payment for a record is a bill with a name, whole or in parts, or it comes back.",
      'Pass once, as in once: "rest", also with times. Leave it out for a subscription.',
    );
  if (once !== null && !input.for)
    return yield* invalid("once names a bill, so it needs for, with the record that it is for.");
  const records = Object.entries(creates ?? {}).flatMap(([collection, list]) =>
    list.map((values) => ({ collection, id: crypto.randomUUID(), values })),
  );
  if (every !== null && records.length > 1)
    return yield* invalid("A payment that comes back creates one record.");
  return {
    title,
    tax: yield* siteTax,
    taxCode,
    amount: { minorUnits, currency },
    goods: null,
    bill: null,
    creates: records,
    opens: opens && opensOf(opens),
    until: until && epochMillis(until.$date),
    every,
    times,
    first: first && first.$money[0],
    for: input.for && nameOf(input.for),
    once,
  } satisfies Sale;
});

/** For the page, which shows the same thing that the site started. */
export const saleOf = (payment: Payment): Omit<Sale, "creates"> & Pick<Payment, "creates"> => ({
  title: payment.title,
  tax: payment.tax,
  taxCode: payment.taxCode,
  amount: { minorUnits: payment.price, currency: payment.currency },
  goods: payment.goods,
  bill: payment.bill,
  creates: payment.creates,
  opens: payment.opens,
  until: payment.opensUntil,
  every: payment.every,
  times: payment.times,
  first: payment.firstPrice,
  for: recordFor(payment),
  once: payment.once,
});
