import { inModule } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { PriceCalls } from "../contract/staff/prices.ts";
import { priceThing, setPrices, showProductPrices } from "../staff/product-prices.ts";
import type { Services } from "./services.ts";

/** What things cost. */
export const prices = {
  things: { price: priceThing },
  layer: PriceCalls.toLayer(
    Effect.map(inModule<Services>(), (handle) => ({
      "shop.prices": handle(showProductPrices),
      "shop.set_prices": handle(setPrices),
    })),
  ),
};
