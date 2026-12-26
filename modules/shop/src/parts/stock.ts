import { inModule } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { StockCalls } from "../contract/staff/stock.ts";
import {
  changeStock,
  listLowStock,
  listStockChanges,
  showStock,
  stockThing,
} from "../staff/stock.ts";
import type { Services } from "./services.ts";

/** How many there are of each variant. */
export const stock = {
  things: { stock: stockThing },
  layer: StockCalls.toLayer(
    Effect.map(inModule<Services>(), (handle) => ({
      "shop.stock": handle(showStock),
      "shop.change_stock": handle(changeStock),
      "shop.low_stock": handle(listLowStock),
      "shop.stock_changes": handle(listStockChanges),
    })),
  ),
};
