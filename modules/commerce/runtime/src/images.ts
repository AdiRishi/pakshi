import type { MediaUses } from "@pakshi/media-service";
import type { Database } from "@pakshi/runtime";
import { and, eq, exists, sql, type SQLWrapper } from "drizzle-orm";
import { Effect } from "effect";

import { productImages, products } from "./tables.js";

/** An image is public while a product shown in the store has it. A hidden one keeps its images too. */
export function mediaUses({ db, run }: Database["Service"]): MediaUses {
  const having = (image: SQLWrapper) => eq(productImages.imageId, image);
  const found = { found: sql`1` };
  const product = eq(products.id, productImages.productId);
  return {
    public: (image) =>
      exists(
        db
          .select(found)
          .from(productImages)
          .innerJoin(products, product)
          .where(and(having(image), eq(products.active, true))),
      ),
    needed: (image) => exists(db.select(found).from(productImages).where(having(image))),
    find: (id) =>
      Effect.map(
        run(
          db
            .select({ id: products.id, title: products.title })
            .from(productImages)
            .innerJoin(products, product)
            .where(eq(productImages.imageId, id))
            .limit(10),
        ),
        (rows) =>
          rows.map(({ id: productId, title }) => ({
            label: { en: "Product", fr: "Produit" },
            title,
            open: `/store/products/${encodeURIComponent(productId)}`,
          })),
      ),
  };
}
