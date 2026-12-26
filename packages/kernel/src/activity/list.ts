import { SaidSchema } from "@repo/definition/schema";
import { type Said, write } from "@repo/definition/texts";
import type { InputOf } from "@repo/module/contract";
import { type KeptValue, LoggedChange } from "@repo/module/host";
import { Call, Database, staffReader } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { forStaff } from "../texts/staff/index.ts";
import type { activity } from "./contract.ts";

const pageSize = 50;
const Text = Schema.NullOr(Schema.String);

const Line = Schema.Struct({
  number: Schema.Int,
  id: Schema.String,
  at: Schema.Int,
  staff_id: Text,
  staff_name: Text,
  operation: Schema.String,
  did: Schema.String,
  note: Text,
  by_button: Text,
  kind: Text,
  collection: Text,
  thing_id: Text,
  thing_name: Schema.NullOr(Schema.fromJsonString(SaidSchema)),
  is_theirs: Schema.BooleanFromBit,
  has_failed: Schema.BooleanFromBit,
  changes: Schema.fromJsonString(Schema.Array(LoggedChange)),
});

export const listActivity = Effect.fnUntraced(function* (input: InputOf<typeof activity, "list">) {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const reader = yield* staffReader;
  const valueFor = (value: typeof KeptValue.Type) =>
    value instanceof Object && "$says" in value ? write(value.$says, reader) : value;
  const { thing, kinds, from, until } = input;
  const allowed = JSON.stringify(staff?.permissions ?? []);
  // A search must not tell that there is something which this person may not see.
  const isTheirs = sql`(needs IS NULL OR needs IN (SELECT value FROM json_each(${allowed})))`;
  const words = input.search.toLowerCase().split(/\s+/u).filter(Boolean).slice(0, 8);
  const wanted = sql.and([
    ...(input.staff === null ? [] : [sql`staff_id = ${input.staff}`]),
    ...(kinds.length ? [sql.in("kind", kinds)] : []),
    ...(thing
      ? [
          sql`kind = ${thing.kind} AND collection IS ${thing.collection} AND thing_id = ${thing.id}
            AND ${isTheirs}`,
        ]
      : []),
    ...(from === null ? [] : [sql`at >= ${from}`]),
    ...(until === null ? [] : [sql`at < ${until}`]),
    ...words.map(
      (word) => sql`(instr(lower(coalesce(staff_name, '')), ${word}) > 0
        OR (${isTheirs} AND instr(lower(coalesce(thing_name, '')), ${word}) > 0))`,
    ),
    ...(input.cursor === null ? [] : [sql`number < ${Number(input.cursor)}`]),
    sql`1`,
  ]);
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Line,
    execute:
      () => sql`SELECT number, id, at, staff_id, staff_name, operation, did, note, by_button, kind, collection,
        thing_id, thing_name, ${isTheirs} AS is_theirs, has_failed, changes
      FROM pakshi_activity WHERE ${wanted} ORDER BY number DESC LIMIT ${pageSize + 1}`,
  });
  const lines = yield* read();
  const page = lines.slice(0, pageSize);
  const last = page.at(-1);
  /** What the sentence says that it was about. */
  const nameIn = ({ is_theirs, thing_name }: typeof Line.Type): Said =>
    is_theirs ? (thing_name ?? forStaff.said("log.gone")) : forStaff.said("log.hidden");
  const sentenceOf = (line: typeof Line.Type): Said => {
    const what = { key: line.did, values: { thing: nameIn(line), button: line.note ?? "" } };
    return line.by_button === null
      ? what
      : forStaff.said("log.byButton", { what, button: line.by_button });
  };
  return {
    items: page.map((line) => ({
      id: line.id,
      at: line.at,
      by: line.staff_id === null ? null : { id: line.staff_id, name: line.staff_name ?? "" },
      says: write(sentenceOf(line), reader),
      operation: line.operation,
      hasFailed: line.has_failed,
      thing:
        line.kind === null
          ? null
          : {
              kind: line.kind,
              collection: line.collection,
              id: line.is_theirs ? line.thing_id : null,
              name:
                line.is_theirs && line.thing_name !== null ? write(line.thing_name, reader) : null,
            },
      changes: line.is_theirs
        ? line.changes.map(({ label, of, entry = null, before, after }) => ({
            label: of === undefined ? write(label, reader) : `${write(label, reader)} (${of})`,
            entry,
            before: valueFor(before),
            after: valueFor(after),
          }))
        : [],
    })),
    nextCursor: last && lines.length > pageSize ? String(last.number) : null,
  };
});
