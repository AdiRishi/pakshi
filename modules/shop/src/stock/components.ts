import type { InputOf } from "@repo/module/contract";
import { Database, isOneOf, Refusal, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import type { stock } from "../contract/stock.ts";
import { forStaff } from "../texts/staff/index.ts";
import { checkWarnings } from "./warnings.ts";

const readComponents = rowsOf(
  Schema.Struct({ item: Schema.String, units: Schema.Int, revision: Schema.Int }),
);

export const components = Effect.fn("stock.components")(function* ({
  variant,
}: InputOf<typeof stock, "components">) {
  const { sql } = yield* Database;
  const rows = yield* readComponents(sql`SELECT item,units,v.component_revision AS revision
    FROM shop_components c JOIN shop_variants v ON v.id=c.variant WHERE c.variant=${variant} ORDER BY item`);
  if (!rows[0])
    return yield* staffRefusal("not_found", forStaff.said("stock.noVariant", { id: variant }));
  return {
    revision: rows[0].revision,
    components: rows.map(({ item, units }) => ({ item, units })),
  };
});

/** Keep the indexed stock list in sync with every variant that consumes these items. */
export const refreshVariants = Effect.fnUntraced(function* (which: Statement<object>) {
  const { sql } = yield* Database;
  return [
    sql<object>`UPDATE shop_variants SET (stock,counted)=(
      SELECT min((i.stock - (i.stock<0)*(c.units-1))/c.units),min(i.counted)
      FROM shop_components c JOIN shop_items i ON i.id=c.item WHERE c.variant=shop_variants.id)
      WHERE ${which}`,
    yield* checkWarnings(which),
  ];
});

export const setComponents = Effect.fn("stock.setComponents")(function* ({
  variant,
  revision,
  components,
}: InputOf<typeof stock, "set_components">) {
  const { sql } = yield* Database;
  const items = components.map((c) => c.item);
  const known = yield* sql`SELECT id FROM shop_items WHERE ${isOneOf(sql, "id", items)}`;
  if (known.length !== items.length)
    return yield* new Refusal({ code: "invalid", message: "Choose distinct stock items." });
  const changed = yield* sql`UPDATE shop_variants SET component_revision=component_revision+1
    WHERE id=${variant} AND component_revision=${revision} RETURNING id`;
  if (!changed.length)
    return yield* new Refusal({
      code: "condition",
      message: "Reload the components before editing them.",
    });
  yield* sql`DELETE FROM shop_components WHERE variant=${variant}`;
  yield* sql`INSERT INTO shop_components(variant,item,units)
    SELECT ${variant},value->>'item',value->>'units' FROM json_each(${JSON.stringify(components)})`;
  for (const statement of yield* refreshVariants(sql`id=${variant}`)) yield* statement;
});

/** A count of a whole kit cannot establish a count for each of its components. */
export const requireOwnItems = Effect.fnUntraced(function* (variants: readonly string[]) {
  const { sql } = yield* Database;
  const [shared] =
    yield* sql`SELECT 1 FROM shop_components WHERE ${isOneOf(sql, "variant", variants)}
    AND (variant<>item OR units<>1) LIMIT 1`;
  const [otherLocation] =
    yield* sql`SELECT 1 FROM shop_levels WHERE ${isOneOf(sql, "item", variants)}
    AND location<>'main' AND on_shelf<>0 LIMIT 1`;
  const [inTransit] =
    yield* sql`SELECT 1 FROM shop_transfer_lines WHERE ${isOneOf(sql, "item", variants)}
    AND remaining>0 LIMIT 1`;
  if (shared || otherLocation || inTransit)
    return yield* new Refusal({
      code: "condition",
      message: "Count each stock item at its location.",
    });
});
