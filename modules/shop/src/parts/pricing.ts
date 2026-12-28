import { defineModule } from "@repo/module/runtime";

import { pricing } from "../contract/pricing.ts";
import { lists, saveList } from "../prices/lists.ts";
import { markets, saveMarket } from "../prices/markets.ts";
import { setPrices, showProductPrices } from "../staff/product-prices.ts";

export const merchantPricing = defineModule(pricing, {
  migrations: [],
  handlers: {
    lists,
    save_list: saveList,
    markets,
    save_market: saveMarket,
    prices: showProductPrices,
    set_prices: setPrices,
  },
});
