import { contract, operation, type InputOf, type OperationsOf } from "@repo/module/contract";
import { answerTo, ask, defineModule, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { type OrderPayment, orderMoney } from "../src/contract/orders.ts";
import { sell } from "../src/index.ts";
import { openSite } from "./site.ts";

const market = contract("market", {
  operations: {
    sell: operation({
      says: "Asks for a part of the price of an order.",
      input: { once: Schema.String, minorUnits: Schema.Int },
      output: Schema.Struct({ id: Schema.String, url: Schema.String }),
      who: { staff: { can: "payments.record" } },
      waits: true,
      log: "never",
    }),
  },
});

/** A site with somebody who sells one order, paid in parts, and who hears of its money. */
export async function openMarket() {
  const order = "order-1";
  const heard: (readonly OrderPayment[])[] = [];
  const stall = { isEmpty: false };
  const seller = defineModule(market, {
    migrations: [],
    handlers: {
      sell: ({ once, minorUnits }: InputOf<typeof market, "sell">) =>
        sell({
          goods: order,
          once,
          title: `The ${once}`,
          amount: { minorUnits, currency: "GBP" },
          lines: [],
          buyer: { name: "Asha", email: "asha@home.example" },
          language: "en-GB",
          returnTo: "/thanks",
          cameFrom: "/market",
          save: Effect.succeed([]),
        }),
    },
    answers: [
      answerTo(orderMoney, "changed", ({ order: changed }) =>
        Effect.gen(function* () {
          heard.push(yield* ask(orderMoney, "of", { order: changed }));
          if (stall.isEmpty)
            return yield* new Refusal({ code: "full", message: "Somebody else has it." });
        }),
      ),
    ],
  });
  const site = await openSite({ seller });
  const asked = site.ask<OperationsOf<typeof market>>();
  return {
    site,
    stall,
    sell: (once: string, minorUnits: number) => asked("market.sell", { once, minorUnits }),
    /** The money of the order as the seller heard it last. */
    latest: () => heard.at(-1) ?? [],
  };
}
