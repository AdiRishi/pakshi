import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { inSteps, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import type { money } from "../contract/staff.ts";
import { testAccounts } from "../provider-tools/account.ts";
import { providerTitle } from "../providers.ts";

const readPayouts = rowsOf(
  Schema.Struct({
    id: Schema.String,
    provider: Schema.String,
    currency: Schema.String,
    at: Schema.Int,
    received: Schema.Int,
    fees: Schema.Int,
    payments: Schema.Int,
  }),
);

const mostShown = 100;

/** The payouts of a time, which a company makes at most a few times a day. */
export const showPayouts = Effect.fnUntraced(function* ({
  steps,
  until,
}: InputOf<typeof money, "payouts">) {
  const { sql } = yield* Books;
  const [from = until] = steps;
  const payouts = yield* readPayouts(sql`SELECT payout AS id, provider, currency,
      max(paid_out_at) AS at, sum(amount - fee) AS received, sum(fee) AS fees,
      sum(kind = 'payment') AS payments
    FROM payments_settled
    WHERE paid_out_at >= ${from} AND paid_out_at < ${until} AND account NOT LIKE ${testAccounts}
    GROUP BY provider, payout, currency ORDER BY at DESC, id`);
  const names = [...new Set(payouts.map(({ provider }) => provider))];
  const titles = new Map(
    yield* Effect.forEach(names, (name) =>
      Effect.map(providerTitle(name), (title) => [name, title] as const),
    ),
  );
  const add = (some: typeof payouts, which: "received" | "fees") =>
    some.reduce((sum, one) => sum + one[which], 0);
  return [...Map.groupBy(payouts, ({ currency }) => currency)].map(([currency, some]) => {
    const amount = (minorUnits: number) => wireMoney(minorUnits, currency);
    return {
      currency,
      received: amount(add(some, "received")),
      fees: amount(add(some, "fees")),
      count: some.length,
      overTime: inSteps(steps, some).map((ofStep) => amount(add(ofStep, "received"))),
      latest: some.slice(0, mostShown).map(({ id, provider, at, received, fees, payments }) => ({
        id,
        provider: titles.get(provider) ?? provider,
        at,
        received: amount(received),
        fees: amount(fees),
        payments,
      })),
    };
  });
});
