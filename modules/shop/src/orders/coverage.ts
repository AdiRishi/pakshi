import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { LineRow } from "./rows.ts";

// Half-open amounts in the sale line's currency. A resend can fill gaps between
// other parcels without moving those parcels onto different receipts.
export const Coverage = Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.Int, Schema.Int])));
type Coverage = typeof Coverage.Type;
export const writeCoverage = Schema.encodeSync(Coverage);

export function portionOf(ranges: Coverage, skip: number, value: number) {
  const result: Coverage[number][] = [];
  for (const [start, end] of ranges) {
    if (!value) break;
    const from = Math.min(end, start + skip);
    skip -= from - start;
    const used = Math.min(value, end - from);
    if (used) result.push([from, from + used]);
    value -= used;
  }
  return result;
}

const readCoverage = rowsOf(Schema.Struct({ line: Schema.String, coverage: Coverage }));

export function coveredBy(ranges: Coverage, share: { start: number; end: number }) {
  return ranges.reduce(
    (sum, [start, end]) =>
      sum + Math.max(0, Math.min(share.end, end) - Math.max(share.start, start)),
    0,
  );
}

export const coverageLeft = Effect.fnUntraced(function* (order: string, includeStranded = false) {
  const { sql } = yield* Database;
  const rows = yield* readCoverage(sql`SELECT x.line_id AS line,x.coverage
    FROM shop_parcels p JOIN shop_parcel_lines x ON x.parcel_id=p.id
    WHERE p.order_id=${order} AND p.decided IS NOT 'again'
      AND NOT (${Number(includeStranded)} AND p.state IN ('back','lost') AND p.decided IS NULL)
    UNION ALL
    SELECT x.line,x.coverage FROM shop_returns r JOIN shop_return_pieces x ON x.inspection=r.id
    WHERE r.order_id=${order} AND r.origin='shelf'`);
  const byLine = Map.groupBy(rows, (row) => row.line);
  return (line: LineRow, value: number) => {
    const taken = (byLine.get(line.id) ?? [])
      .flatMap((row) => row.coverage)
      .sort(([a], [b]) => a - b);
    const free: Coverage[number][] = [];
    let next = 0;
    for (const [start, end] of taken) {
      if (start > next) free.push([next, start]);
      next = end;
    }
    if (next < line.value) free.push([next, line.value]);
    return portionOf(free, 0, value);
  };
});
