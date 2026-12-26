import { inModule } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ProductsFileCalls } from "../contract/staff/products-file.ts";
import { ProductCalls } from "../contract/staff/products.ts";
import { countInCategories } from "../staff/category-counts.ts";
import { copiedProductThing, copyProduct } from "../staff/copy.ts";
import { checkImport, importProducts } from "../staff/import-products.ts";
import { showPrices } from "../staff/price-list.ts";
import type { Services } from "./services.ts";

/** What staff do with products beside their texts. */
export const products = {
  things: { copied_product: copiedProductThing },
  layer: Layer.merge(
    ProductCalls.toLayer(
      Effect.map(inModule<Services>(), (handle) => ({
        "shop.copy_product": handle(copyProduct),
        "shop.price_list": handle(showPrices),
        "shop.category_counts": handle(countInCategories),
      })),
    ),
    ProductsFileCalls.toLayer(
      Effect.map(inModule<Services>(), (handle) => ({
        "shop.check_import": handle(checkImport),
        "shop.import_products": handle(importProducts),
      })),
    ),
  ),
};
