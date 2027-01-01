import { wholeOf } from "@repo/definition/numbers";
import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Database, type ReadThing, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { cashSettings } from "../checkout/cash.ts";
import { depositRate } from "../checkout/deposit.ts";
import type { waysToPay } from "../contract/staff/ways.ts";
import { shopOfSite } from "../site.ts";
import { forStaff } from "../texts/staff/index.ts";
import { maybeMinor, minorOf } from "./amounts.ts";

export const showWays = Effect.fnUntraced(function* () {
  const { currency } = yield* shopOfSite;
  const { is_on: isOn, fee, most, unit, deliveries } = yield* cashSettings(currency);
  return {
    depositRate: yield* depositRate,
    cash: {
      isOn,
      fee: wireMoney(fee, currency),
      most: most === null ? null : wireMoney(most, currency),
      onlyWhole: unit > 1,
      deliveries,
    },
  };
});

export const saveCash = Effect.fn("ways_to_pay.saveCash")(function* ({
  isOn,
  fee,
  most,
  onlyWhole,
  deliveries,
}: InputOf<typeof waysToPay, "save_cash">) {
  const { sql } = yield* Database;
  const { currency } = yield* shopOfSite;
  const row = {
    is_on: Number(isOn),
    fee: yield* minorOf(fee),
    most: yield* maybeMinor(most),
    unit: onlyWhole ? wholeOf(currency) : 1,
    deliveries: deliveries && JSON.stringify(deliveries),
  };
  yield* sql`INSERT INTO shop_ways ${sql.insert({ way: "cash", currency, ...row })}
    ON CONFLICT (way, currency) DO UPDATE SET ${sql.update(row)}`;
});

export const saveDeposit = Effect.fn("ways_to_pay.saveDeposit")(function* ({
  from,
  rate,
}: InputOf<typeof waysToPay, "save_deposit">) {
  const { sql } = yield* Database;
  const changed =
    yield* sql`UPDATE shop_deposits SET rate = ${rate} WHERE rate IS ${from} RETURNING id`;
  if (!changed.length) return yield* staffRefusal("condition", forStaff.said("ways.changed"));
});

export const waysThing: ReadThing<Database> = Effect.fnUntraced(function* (input) {
  if (typeof input === "object" && input && "rate" in input)
    return {
      kind: "ways_to_pay",
      id: "deposit",
      name: forStaff.said("ways.deposit"),
      needs: "settings.edit",
      fields: { rate: { label: forStaff.said("ways.rate"), value: yield* depositRate } },
    };
  const { currency } = yield* Effect.orDie(shopOfSite);
  const { is_on: isOn, fee, most } = yield* cashSettings(currency);
  return {
    kind: "ways_to_pay",
    id: "cash",
    name: forStaff.said("ways.cash"),
    needs: "settings.edit",
    fields: {
      isOn: { label: forStaff.said("log.isOn"), value: isOn },
      fee: { label: forStaff.said("log.fee"), value: wireMoney(fee, currency) },
      most: {
        label: forStaff.said("log.largest"),
        value: most === null ? null : wireMoney(most, currency),
      },
    },
  };
});
