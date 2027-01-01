import { partOf } from "@repo/definition/numbers";
import { Call, Database, rowsOf } from "@repo/module/runtime";
import { Providers } from "@repo/payments";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const read = rowsOf(Schema.Struct({ rate: Schema.NullOr(Schema.Int) }));

export const depositRate = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [settings] = yield* read(sql`SELECT rate FROM shop_deposits`);
  return settings?.rate ?? null;
});

/** Freeze the amount due today in the quote, before the buyer agrees to pay. */
export const depositFor = Effect.fnUntraced(function* (currency: string) {
  const rate = yield* depositRate;
  const name = (yield* Call).release.definition.payments?.currencies[currency];
  if (rate === null || !name) return () => null;
  const provider = yield* (yield* Providers).about(name);
  if (!provider) return () => null;
  const minimum = Math.max(1, provider.least(currency));
  return (total: number) => {
    const amount = partOf(total, rate, 10_000);
    return amount >= minimum && total - amount >= minimum ? amount : null;
  };
});
