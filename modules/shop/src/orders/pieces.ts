import { nameOfThing } from "@repo/definition/values";
import { Database, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { ParcelItems } from "../contract/orders.ts";
import { add, drop } from "../rules/books.ts";
import { orderChanged } from "../staff/refuse.ts";
import { missingOf, notHere } from "../stock/allocation.ts";
import { forStaff } from "../texts/staff/index.ts";
import { ridesAlong } from "./cash.ts";
import { chargeOnly, coverageLeft, writeCoverage } from "./coverage.ts";
import type { ParcelRow } from "./parcels.ts";
import {
  hereOf,
  itemsIn,
  type LineRow,
  poolHere,
  poolOut,
  writeHere,
  writeOut,
  writeTaxes,
} from "./rows.ts";

type Pieces = typeof ParcelItems.Type;

export const unitsOf = (all: Pieces, line: string) =>
  all.reduce((sum, one) => sum + (one.line === line ? one.quantity : 0), 0);
export const samePieces = (some: Pieces, others: Pieces) =>
  [...some, ...others].every(({ line }) => unitsOf(some, line) === unitsOf(others, line));

export const packableFor = Effect.fnUntraced(function* (id: string) {
  const missing = yield* missingOf([id]);
  return (line: LineRow) => hereOf(line) - notHere(missing(line));
});

export const checkChosen = Effect.fnUntraced(function* (
  chosen: Pieces,
  lines: readonly LineRow[],
  packable: (line: LineRow) => number,
) {
  const items = itemsIn(lines);
  for (const [id, some] of Map.groupBy(chosen, ({ line }) => line)) {
    const line = items.find((one) => one.id === id);
    const wrong = { fields: ["items"] };
    if (!line) return yield* staffRefusal("invalid", forStaff.said("order.noLine", { id }), wrong);
    const here = hereOf(line);
    // Another packer may have taken some units since staff chose the quantity.
    if (some.some(({ of = here }) => of !== here)) return yield* orderChanged;
    const units = unitsOf(some, id);
    if (units > here) {
      const says = forStaff.said("order.tooMany", { most: String(here), thing: nameOfThing(line) });
      return yield* staffRefusal("condition", says, wrong);
    }
    if (units > packable(line))
      return yield* staffRefusal("condition", forStaff.said("stock.notHere"));
  }
});

export const assignParcelLines = Effect.fnUntraced(function* (
  { id, order_id, collect }: Pick<ParcelRow, "id" | "order_id" | "collect">,
  lines: readonly LineRow[],
  pieces: Pieces,
) {
  if (!pieces.length) return [];
  const { sql } = yield* Database;
  const coverage = collect === null ? yield* coverageLeft(order_id) : null;
  return lines.flatMap((line) => {
    const units = ridesAlong(line) ? line.quantity : unitsOf(pieces, line.id);
    if (units === 0 || units > hereOf(line)) return [];
    const { gone, left } = drop(poolHere(line), units);
    const { value } = gone;
    const row = {
      parcel_id: id,
      line_id: line.id,
      units,
      coverage: writeCoverage(coverage ? coverage(line, gone) : chargeOnly(value)),
      value,
      taxes: writeTaxes(gone.taxes),
    };
    const now = { ...writeHere(left), ...writeOut(add(poolOut(line), gone)) };
    return [
      sql<object>`INSERT INTO shop_parcel_lines ${sql.insert(row)}`,
      sql<object>`UPDATE shop_order_lines SET ${sql.update(now)} WHERE id = ${line.id}`,
    ];
  });
});
