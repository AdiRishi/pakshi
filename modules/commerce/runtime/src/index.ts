import { CatalogueQuery } from "@repo/commerce-contract";
import * as Inventory from "@repo/inventory";
import * as Catalogue from "@repo/product-catalogue";
import { Effect, Option, Schema } from "effect";

import { staffOperations } from "./staff.js";
import { table, type Database } from "./writes.js";

export type * from "@repo/commerce-contract/site";

export interface CommerceOptions {
  readonly db: Database;
}

const query = Schema.decodeUnknownOption(CatalogueQuery, { onExcessProperty: "error" });

export function makeCommerce({ db }: CommerceOptions) {
  const initialize = () =>
    Effect.asVoid(
      Effect.promise(() =>
        db.batch([table, ...Catalogue.tables, ...Inventory.tables].map((sql) => db.prepare(sql))),
      ),
    );
  const catalogue = Effect.fnUntraced(function* (input: CatalogueQuery) {
    const data = query(input);
    if (Option.isNone(data)) return null;
    return yield* Effect.promise(() => Catalogue.catalogue(db, data.value));
  });

  return { initialize, site: { catalogue }, staff: staffOperations(db) };
}
