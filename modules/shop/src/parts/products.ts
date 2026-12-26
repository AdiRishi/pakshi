import { inModule } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { ProductCalls } from "../contract/staff/products.ts";
import { countInCategories } from "../staff/category-counts.ts";
import { copiedProductThing, copyProduct } from "../staff/copy.ts";
import { showPrices } from "../staff/price-list.ts";
import type { Services } from "./services.ts";

/** What staff do with products beside their texts. */
export const products = {
  things: { copied_product: copiedProductThing },
  layer: ProductCalls.toLayer(
    Effect.map(inModule<Services>(), (handle) => ({
      "shop.copy_product": handle(copyProduct),
      "shop.price_list": handle(showPrices),
      "shop.category_counts": handle(countInCategories),
    })),
  ),
};
