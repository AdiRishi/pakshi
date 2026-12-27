import type { Scalar } from "@repo/fields";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { isContent } from "../schema/layout.ts";
import { allOf } from "../schema/text.ts";
import type { Capacity } from "./rules.ts";

const readRoom = rowsOf(Schema.Struct({ room: Schema.NullOr(Schema.Finite) }));

// A negative result matters on writes. Only the availability shown to visitors stops at zero.
export const remaining = Effect.fnUntraced(function* (
  capacity: Capacity,
  values: readonly (Scalar | null)[],
  visitor?: { readonly now: number; readonly mine: string },
) {
  const { sql } = yield* Database;
  const { rule, table, value, takes, amount } = capacity;
  const wanted = [...capacity.place, ...(rule.during ?? [])];
  const from = `WITH p AS MATERIALIZED (SELECT ? AS now, ? AS mine${wanted.map((_, index) => `, ? AS v${index}`).join("")})`;
  const asked = (field: string) => `p.v${wanted.indexOf(field)}`;
  const most = capacity.most(asked);
  const there = [
    takes("e"),
    ...capacity.place.map((field) => `${value(field, "e")} = ${asked(field)}`),
    ...(!visitor || isContent(capacity.collection.definition)
      ? []
      : [
          `e.held_until IS NULL OR (e.held_until > p.now
            AND e.held_by NOT IN (SELECT value FROM json_each(p.mine)))`,
        ]),
  ];
  const parameters = [visitor?.now ?? null, visitor?.mine ?? null, ...values];
  const read = (rest: string) => readRoom(sql.unsafe<object>(`${from}${rest}`, parameters));
  if (!rule.during) {
    const [row] = yield* read(` SELECT ${most} -
      (SELECT coalesce(sum(${amount("e")}), 0) FROM ${table} e WHERE ${allOf(there)}) AS room FROM p`);
    return row?.room ?? 0;
  }
  const [starts, ends] = rule.during;
  const start = value(starts, "e");
  const end = value(ends, "e");
  // Use the end index to skip the history of a room. Simultaneous arrivals and departures cancel.
  const overlap = allOf([
    ...there,
    `${start} < ${end}`,
    `+${start} < ${asked(ends)}`,
    `${end} > ${asked(starts)}`,
  ]);
  const [row] = yield* read(`,
    bookings AS MATERIALIZED (
      SELECT ${start} AS begins, ${end} AS ends, ${amount("e")} AS amount
      FROM p CROSS JOIN ${table} e WHERE ${overlap}
    ), changes AS (
      SELECT begins AS at, amount AS delta FROM bookings
      UNION ALL SELECT ends, -amount FROM bookings
    ), usage AS (
      SELECT sum(delta) OVER (ORDER BY at) AS occupied FROM changes
    )
    SELECT ${most} - coalesce((SELECT max(occupied) FROM usage), 0) AS room FROM p`);
  return row?.room ?? 0;
});
