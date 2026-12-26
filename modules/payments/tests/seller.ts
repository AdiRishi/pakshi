import { contract, operation, type InputOf, type OperationsOf } from "@repo/module/contract";
import { answerTo, ask, defineModule, Refusal, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { type OrderPayment, orderMoney } from "../src/contract/orders.ts";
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
  const stall = { isEmpty: false, breaksWith: 0 };
  const seller = defineModule(market, {
    migrations: [],
    handlers: {
      sell: Effect.fnUntraced(function* ({ once, minorUnits }: InputOf<typeof market, "sell">) {
        const payment = {
          order,
          once,
          title: `The ${once}`,
          amount: minorUnits,
          currency: "GBP",
          buyer: { accountId: null, guest: null, name: "Asha", email: "asha@home.example" },
          language: "en-GB",
          returnTo: "/thanks",
          cameFrom: "/market",
        };
        yield* ask(orderMoney, "prepare", payment);
        return yield* transaction(ask(orderMoney, "start", payment));
      }),
    },
    answers: [
      answerTo(orderMoney, "changed", ({ order: changed }) =>
        Effect.gen(function* () {
          heard.push(yield* ask(orderMoney, "of", { order: changed }));
          const all = heard.at(-1) ?? [];
          if (all.some(({ takenOutside }) => takenOutside > 0 && takenOutside === stall.breaksWith))
            return yield* Effect.die(new Error("The seller breaks."));
          if (stall.isEmpty)
            return yield* new Refusal({ code: "full", message: "Somebody else has it." });
          return false;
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
