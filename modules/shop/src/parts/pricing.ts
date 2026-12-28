import { defineModule } from "@repo/module/runtime";

import { pricing } from "../contract/pricing.ts";
import { markets, saveMarket } from "../prices/markets.ts";
import { setPrices, showProductPrices } from "../staff/product-prices.ts";

export const merchantPricing = defineModule(pricing, {
  migrations: [],
  handlers: { markets, save_market: saveMarket, prices: showProductPrices, set_prices: setPrices },
});
