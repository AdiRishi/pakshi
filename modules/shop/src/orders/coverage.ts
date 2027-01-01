import { exact, partOf, sumOf } from "@repo/definition/numbers/server";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Pool } from "../rules/books.ts";
import type { LineRow } from "./rows.ts";

// A replacement carries the original payments and can have a separate charge of its own.
// Half-open ranges keep both tied to the same units through split dispatches and resends.
const Ranges = Schema.Array(Schema.Tuple([Schema.Int, Schema.Int]));
type Ranges = typeof Ranges.Type;
export const Coverage = Schema.fromJsonString(Schema.Struct({ charge: Ranges, carried: Ranges }));
type Coverage = typeof Coverage.Type;
export const writeCoverage = Schema.encodeSync(Coverage);
export const chargeOnly = (value: number): Coverage => ({ charge: [[0, value]], carried: [] });

function portionOf(ranges: Ranges, skip: number, value: number) {
  const result: Ranges[number][] = [];
  for (const [start, end] of ranges) {
    if (!value) break;
    const from = Math.min(end, exact(start).plus(skip).units);
    skip = exact(skip).plus(start).minus(from).units;
    const used = Math.min(value, exact(end).minus(from).units);
    if (used) result.push([from, sumOf([from, used])]);
    value = exact(value).minus(used).units;
  }
  return result;
}

const total = (ranges: Ranges) =>
  exact(0).plus(...ranges.map(([start, end]) => exact(end).minus(start))).units;

export const pieceValue = ({ value, coverage }: { value: number; coverage: Coverage }) =>
  sumOf([value, total(coverage.carried)]);

export function portionOfParcel(
  { coverage, units, value }: Pool & { coverage: Coverage },
  left: Pool,
  gone: Pool,
) {
  const carried = total(coverage.carried);
  const used = units - left.units;
  const start = partOf(carried, used, units);
  return {
    charge: portionOf(coverage.charge, exact(value).minus(left.value).units, gone.value),
    carried: portionOf(
      coverage.carried,
      start,
      exact(partOf(carried, used + gone.units, units)).minus(start).units,
    ),
  };
}

const readCoverage = rowsOf(
  Schema.Struct({ line: Schema.String, units: Schema.Int, coverage: Coverage }),
);

function uncovered(taken: Ranges, amount: number) {
  const free: Ranges[number][] = [];
  let next = 0;
  for (const [start, end] of taken.toSorted(([a], [b]) => a - b)) {
    if (start > next) free.push([next, start]);
    next = Math.max(next, end);
  }
  if (next < amount) free.push([next, amount]);
  return free;
}

function carriedLeft(line: LineRow, taken: readonly { coverage: Coverage }[]) {
  return uncovered(
    taken.flatMap((row) => row.coverage.carried),
    exact(line.exchange_value ?? line.value).minus(line.value).units,
  );
}

const reservedCoverage = Effect.fnUntraced(function* (
  order: string,
  purpose: "dispatch" | "shelf" | "cancel",
) {
  const { sql } = yield* Database;
  const parcels =
    purpose === "cancel"
      ? sql`p.state='delivered'`
      : sql`p.decided IS NOT 'again'
      AND NOT (${Number(purpose === "shelf")} AND p.state IN ('back','lost') AND p.decided IS NULL)`;
  const rows = yield* readCoverage(sql`SELECT x.line_id AS line,x.units,x.coverage
    FROM shop_parcels p JOIN shop_parcel_lines x ON x.parcel_id=p.id
    WHERE p.order_id=${order} AND ${parcels}
    UNION ALL
    SELECT x.line,x.units,x.coverage FROM shop_returns r JOIN shop_return_pieces x ON x.inspection=r.id
    WHERE r.order_id=${order} AND (${Number(purpose === "cancel")} OR r.origin='shelf')`);
  return Map.groupBy(rows, (row) => row.line);
});

// A buyer can return items before the delivery scan. Their inspection reserves
// its own ranges, which may also appear in a delivered parcel.
export const undeliveredCoverage = Effect.fnUntraced(function* (order: string) {
  const byLine = yield* reservedCoverage(order, "cancel");
  return (line: LineRow) => carriedLeft(line, byLine.get(line.id) ?? []);
});

export const coverageLeft = Effect.fnUntraced(function* (order: string, includeStranded = false) {
  const byLine = yield* reservedCoverage(order, includeStranded ? "shelf" : "dispatch");
  return (line: LineRow, { units, value }: Pool) => {
    const taken = byLine.get(line.id) ?? [];
    const charge = uncovered(
      taken.flatMap((row) => row.coverage.charge),
      line.value,
    );
    const carried = carriedLeft(line, taken);
    const left = taken.reduce((count, row) => count - row.units, line.quantity);
    return {
      charge: portionOf(charge, 0, value),
      carried: portionOf(carried, 0, partOf(total(carried), units, left)),
    };
  };
});
