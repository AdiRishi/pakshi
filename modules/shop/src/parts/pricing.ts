import { defineModule } from "@repo/module/runtime";

import { pricing } from "../contract/pricing.ts";
import { acceptedQuote } from "../prices/accepted.ts";
import { archiveList, lists, listThing, saveList } from "../prices/lists.ts";
import { markets, marketThing, openMarket, saveMarket } from "../prices/markets.ts";
import { readiness } from "../prices/readiness.ts";
import { audiences, findVariants } from "../prices/variants.ts";
import { setPrices, showProductPrices } from "../staff/product-prices.ts";
import {
  archivePromotion,
  listPromotions,
  onePromotion,
  promotionThing,
  savePromotion,
} from "../staff/promotions.ts";

export const merchantPricing = defineModule(pricing, {
  migrations: [],
  things: { market: marketThing, price_list: listThing, promotion: promotionThing },
  handlers: {
    promotions: listPromotions,
    promotion: onePromotion,
    save_promotion: savePromotion,
    archive_promotion: archivePromotion,
    quote: acceptedQuote,
    groups: () => audiences,
    variants: findVariants,
    lists,
    save_list: saveList,
    archive_list: archiveList,
    markets,
    readiness: () => readiness,
    save_market: saveMarket,
    open_market: openMarket,
    prices: showProductPrices,
    set_prices: setPrices,
  },
});
