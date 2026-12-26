import type { Collections } from "@repo/data";
import { defineModule, type Module } from "@repo/module/runtime";
import type { PaymentsServices } from "@repo/payments";

import { stock as contract } from "../contract/stock.ts";
import { countStock, receiveStock, takeOutStock } from "../stock/correct.ts";
import { listStock, stockHistory, stockOf } from "../stock/read.ts";
import { stockThing } from "../stock/thing.ts";

const { operations } = defineModule(contract, {
  migrations: [],
  handlers: {
    of: stockOf,
    list: listStock,
    count: countStock,
    receive: receiveStock,
    take_out: takeOutStock,
    history: stockHistory,
  },
});

/** How many there are of each variant. */
export const stock: Pick<Module<PaymentsServices | Collections>, "operations" | "things"> = {
  operations,
  things: { stock: stockThing },
};
