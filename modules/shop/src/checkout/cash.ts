import { decimalsOf } from "@repo/definition/values";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const CashRow = Schema.Struct({
  is_on: Schema.BooleanFromBit,
  fee: Schema.Int,
  most: Schema.NullOr(Schema.Int),
  /** What a courier takes only whole ones of, in the smallest unit of the currency. */
  unit: Schema.Int,
  deliveries: Schema.NullOr(Schema.fromJsonString(Schema.Array(Schema.String))),
});
export type CashRow = typeof CashRow.Type;
const decode = Schema.decodeUnknownEffect(Schema.Array(CashRow));

/** So many of the smallest unit are a whole rupee, or pound. */
export const wholeOf = (currency: string) => 10 ** decimalsOf(currency);

/** Where nobody has coins for the smaller units any more. */
const withoutCoins = new Set(["INR", "MUR", "LKR", "NPR", "PKR", "BDT", "KES"]);

/** What staff have set for cash on delivery, or what a shop begins with. */
export const cashSettings = Effect.fnUntraced(function* (currency: string) {
  const { sql } = yield* Database;
  const rows = yield* sql<object>`SELECT is_on, fee, most, unit, deliveries FROM shop_ways
    WHERE way = 'cash' AND currency = ${currency}`;
  const [found] = yield* Effect.orDie(decode(rows));
  const begins: CashRow = {
    is_on: false,
    fee: 0,
    most: null,
    unit: withoutCoins.has(currency) ? wholeOf(currency) : 1,
    deliveries: null,
  };
  return found ?? begins;
});

interface Priced {
  readonly id: string;
  readonly collects: boolean;
  readonly price: number;
}

/**
 * What an order costs if it is paid at the door, or `null` if it can't be. `things` is what the things in it
 * cost after a code. The odd part comes off their price.
 */
export function withCash(
  { is_on: isOn, fee, most, unit, deliveries }: CashRow,
  things: number,
  { id, collects, price }: Priced,
) {
  if (!isOn || collects || (deliveries !== null && !deliveries.includes(id))) return null;
  const all = things + price + fee;
  const odd = all % unit;
  const total = all - odd;
  if (total === 0 || odd > things || (most !== null && total > most)) return null;
  return { fee, odd, total, unit };
}
