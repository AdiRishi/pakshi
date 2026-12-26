import { inModule } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { SalesCalls } from "../contract/staff/sales.ts";
import { exportOrders, showSales } from "../staff/sales.ts";
import type { Services } from "./services.ts";

/** What the shop has sold. */
export const sales = {
  layer: SalesCalls.toLayer(
    Effect.map(inModule<Services>(), (handle) => ({
      "shop.sales": handle(showSales),
      "shop.export_orders": handle(exportOrders),
    })),
  ),
};
