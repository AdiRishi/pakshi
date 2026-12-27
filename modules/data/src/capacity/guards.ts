import type { Scalar } from "@repo/fields";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import type { Condition } from "../reading/scope.ts";
import { carryOut, type Part } from "../writing/parts.ts";
import { fullCapacity, invalidCapacity } from "../writing/rules.ts";
import { remaining } from "./remaining.ts";
import type { Capacity } from "./rules.ts";

const scalar = Schema.Union([Schema.String, Schema.Finite]);
const Occupancy = Schema.Struct({
  id: Schema.String,
  place: Schema.fromJsonString(Schema.Array(Schema.NullOr(scalar))),
  period: Schema.NullOr(Schema.fromJsonString(Schema.Tuple([scalar, scalar]))),
  amount: Schema.Finite,
});
type Occupancy = typeof Occupancy.Type;
const readOccupancy = rowsOf(Occupancy);

const occupancy = Effect.fnUntraced(function* (capacity: Capacity, targets: readonly Condition[]) {
  const { sql } = yield* Database;
  const { rule, value, takes, amount, table, place } = capacity;
  const fields = place.map((field) => value(field, "e"));
  const period = rule.during
    ? `json_array(${value(rule.during[0], "e")}, ${value(rule.during[1], "e")})`
    : "NULL";
  const occupied = new Map<string, Occupancy>();
  for (const { text, values } of targets) {
    const rows = yield* readOccupancy(
      sql.unsafe<object>(
        `SELECT e.id, json_array(${fields.join(", ")}) AS place,
        ${period} AS period, ${amount("e")} AS amount
        FROM ${table} e WHERE (${text}) AND ${takes("e")}`,
        values,
      ),
    );
    for (const row of rows) occupied.set(row.id, row);
  }
  return occupied;
});

// A lower limit does not displace anyone. Only intervals with a net increase need a recount.
function* increases(before: readonly Occupancy[], after: readonly Occupancy[]) {
  const changes = [...before.map((row) => ({ ...row, amount: -row.amount })), ...after];
  for (const group of Object.values(Arr.groupBy(changes, (row) => JSON.stringify(row.place)))) {
    const { place, period } = group[0];
    if (!period) {
      if (group.reduce((total, row) => total + row.amount, 0) > 0) yield place;
      continue;
    }
    const deltas = new Map<Scalar, number>();
    for (const row of group) {
      if (!row.period) continue;
      const [start, end] = row.period;
      const { amount } = row;
      deltas.set(start, (deltas.get(start) ?? 0) + amount);
      deltas.set(end, (deltas.get(end) ?? 0) - amount);
    }
    let extra = 0;
    let previous: Scalar | undefined;
    for (const at of [...deltas.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (extra > 0 && previous !== undefined) yield [...place, previous, at];
      extra += deltas.get(at) ?? 0;
      previous = at;
    }
  }
}

const checkCapacity = Effect.fnUntraced(function* (
  capacity: Capacity,
  before: ReadonlyMap<string, Occupancy>,
  after: ReadonlyMap<string, Occupancy>,
) {
  const changed = [...after.values()].filter((row) => !Equal.equals(row, before.get(row.id)));
  if (!changed.length) return;
  for (const { period, amount } of changed) {
    if (period && period[0] >= period[1]) return yield* invalidCapacity(capacity, "period");
    if (amount < 1) return yield* invalidCapacity(capacity, "amount");
  }
  const released = [...before.values()].filter((row) => !Equal.equals(row, after.get(row.id)));
  for (const values of increases(released, changed)) {
    if ((yield* remaining(capacity, values)) < 0) return yield* fullCapacity(capacity);
  }
});

interface Affected {
  readonly capacity: Capacity;
  readonly targets: readonly Condition[];
}

export function withinCapacity(
  rules: readonly Affected[],
  writes: readonly Part[],
): readonly Part[] {
  if (!rules.length) return writes;
  const save = Effect.gen(function* () {
    const snapshots = yield* Effect.forEach(rules, ({ capacity, targets }) =>
      Effect.map(occupancy(capacity, targets), (before) => ({ capacity, targets, before })),
    );
    yield* carryOut(writes);
    for (const { capacity, targets, before } of snapshots) {
      const after = yield* occupancy(capacity, targets);
      yield* checkCapacity(capacity, before, after);
    }
  });
  return [{ look: save }];
}
