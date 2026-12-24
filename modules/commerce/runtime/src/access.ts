import type { NamedResource } from "@pakshi/access-service";
import type { Database } from "@pakshi/runtime";
import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";

import { products, variants } from "./tables.js";

/** What the shop's variants open, for staff who give it to someone. */
export const soldAccess = ({ db, run }: Database["Service"]) =>
  Effect.suspend(() =>
    run(
      db
        .select({ product: products.title, variant: variants.title, sells: variants.fulfilment })
        .from(variants)
        .innerJoin(products, eq(products.id, variants.productId))
        .where(sql`json_extract(${variants.fulfilment}, '$.kind') = 'access'`),
    ),
  ).pipe(
    Effect.map((rows) =>
      rows.flatMap(({ product, variant, sells }): NamedResource[] => {
        if (sells.kind !== "access") return [];
        const title = variant === product ? product : `${product}, ${variant}`;
        return [{ resource: sells.resource, title }];
      }),
    ),
  );
