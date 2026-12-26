import { PermissionSchema, SaidSchema } from "@repo/definition/schema";
import { type Said, write } from "@repo/definition/texts";
import type { InputOf } from "@repo/module/contract";
import { type KeptValue, LoggedChange } from "@repo/module/host";
import {
  Call,
  checkLimit,
  Database,
  mayDo,
  readPage,
  rowsOf,
  staffReader,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { forStaff } from "../texts/staff/index.ts";
import type { activity } from "./contract.ts";

const Text = Schema.NullOr(Schema.String);

const Line = Schema.Struct({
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
  needs: Schema.NullOr(Schema.fromJsonString(Schema.Array(PermissionSchema))),
  changes: Schema.fromJsonString(Schema.Array(LoggedChange)),
  has_failed: Schema.BooleanFromBit,
  together: Text,
  is_gone: Schema.BooleanFromBit,
  as_many: Schema.Int,
});
const readLines = Schema.decodeUnknownEffect(Schema.Array(Line));

const mostWords = 8;

/** An erase takes the name, and staff still have to see that two lines are about the same person. */
const whatIsGone = ({
  kind,
  thing_id: id,
}: {
  readonly kind: string | null;
  readonly thing_id: string | null;
}) =>
  kind === "person" && id !== null
    ? forStaff.said("log.goneAccount", { id })
    : forStaff.said("log.gone");

export const listActivity = Effect.fnUntraced(function* (input: InputOf<typeof activity, "list">) {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const reader = yield* staffReader;
  const valueFor = (value: KeptValue) =>
    value instanceof Object && "$says" in value ? write(value.$says, reader) : value;
  const { limit, cursor, total: counts, ...asked } = input;
  const { thing, together, line, kinds, from, until } = asked;
  const allowed = JSON.stringify(staff?.permissions ?? []);
  // A search must not tell that there is something which this person may not see.
  const isTheirs = sql`(needs IS NULL OR NOT EXISTS (SELECT 1 FROM json_each(needs)
    WHERE value NOT IN (SELECT value FROM json_each(${allowed}))))`;
  const words = (input.search ?? "").split(/\s+/u).filter(Boolean);
  const wanted = sql.and([
    // What somebody did to many at once is one line, until somebody asks for one thing or for all of it.
    thing || together !== undefined || line !== undefined
      ? sql`1`
      : sql`(together IS NULL OR number = (SELECT max(number) FROM pakshi_activity others
          WHERE others.together = pakshi_activity.together))`,
    ...(together === undefined ? [] : [sql`together = ${together}`]),
    ...(input.staff === undefined ? [] : [sql`staff_id = ${input.staff}`]),
    ...(kinds ? [sql.in("kind", kinds)] : []),
    ...(line === undefined ? [] : [sql`id = ${line}`]),
    ...(thing
      ? [
          sql`kind = ${thing.kind} AND collection IS ${thing.collection} AND thing_id = ${thing.id}
            AND ${isTheirs}`,
        ]
      : []),
    ...(from === undefined ? [] : [sql`at >= ${from}`]),
    ...(until === undefined ? [] : [sql`at < ${until}`]),
    ...words.slice(0, mostWords).map(
      // SQLite makes both of them small, because it does that to fewer letters than JavaScript.
      (word) => sql`(instr(lower(coalesce(staff_name, '')), lower(${word})) > 0 OR (${isTheirs}
        AND instr(lower(coalesce(json_extract(thing_name, '$'), '')), lower(${word})) > 0))`,
    ),
  ]);
  const [text, values] = sql`${wanted}`.compile();
  const { rows, nextCursor, total, seen } = yield* readPage({
    columns: `id, at, staff_id, staff_name, operation, did, note, by_button, kind, collection, thing_id, thing_name,
      needs, changes, has_failed, together, iif(together IS NULL, 1, (SELECT count(*)
        FROM pakshi_activity others WHERE others.together = pakshi_activity.together)) AS as_many,
      coalesce((SELECT later.is_gone FROM pakshi_activity later WHERE later.kind = pakshi_activity.kind
        AND later.collection IS pakshi_activity.collection AND later.thing_id = pakshi_activity.thing_id
        ORDER BY later.number DESC LIMIT 1), 0) AS is_gone`,
    from: "pakshi_activity",
    where: { text, values },
    order: [{ value: "number", is: "number", direction: "desc" }],
    limit: yield* checkLimit(limit),
    cursor,
    total: counts,
    list: ["activity", JSON.stringify(asked)],
  });
  return {
    items: (yield* readLines(rows)).map((line) => {
      const mayRead = line.needs === null || mayDo(staff, line.needs);
      const thing: Said = line.thing_name ?? whatIsGone(line);
      const what = { key: line.did, values: { thing, note: line.note ?? "" } };
      const says: Said = !mayRead
        ? forStaff.said("log.hidden")
        : line.by_button === null
          ? what
          : forStaff.said("log.byButton", { what, button: line.by_button });
      return {
        id: line.id,
        at: line.at,
        by: line.staff_id === null ? null : { id: line.staff_id, name: line.staff_name ?? "" },
        says: write(says, reader),
        isHidden: !mayRead,
        operation: line.operation,
        hasFailed: line.has_failed,
        together: line.together === null ? null : { id: line.together, count: line.as_many },
        thing:
          line.kind === null
            ? null
            : {
                kind: line.kind,
                collection: line.collection,
                id: mayRead ? line.thing_id : null,
                name: mayRead && line.thing_name !== null ? write(line.thing_name, reader) : null,
                isGone: mayRead && line.is_gone,
              },
        changes: mayRead
          ? line.changes
              .filter(({ needs }) => needs === undefined || mayDo(staff, needs))
              .map(({ label, of, entry = null, before, after, isForgotten = false }) => ({
                label: of === undefined ? write(label, reader) : `${write(label, reader)} (${of})`,
                entry,
                before: valueFor(before),
                after: valueFor(after),
                isForgotten,
              }))
          : [],
      };
    }),
    nextCursor,
    total,
    seen,
  };
});

const readPeople = rowsOf(Schema.Struct({ id: Schema.String, name: Schema.String }));

/** It steps from one to the next in the index, and never reads all lines of anybody. */
export const peopleInActivity = Effect.gen(function* () {
  const { sql } = yield* Database;
  return yield* readPeople(sql`WITH RECURSIVE one (id) AS (
      SELECT min(staff_id) FROM pakshi_activity
      UNION ALL SELECT (SELECT min(staff_id) FROM pakshi_activity WHERE staff_id > one.id)
        FROM one WHERE one.id IS NOT NULL)
    SELECT id, coalesce((SELECT staff_name FROM pakshi_activity
      WHERE staff_id = one.id ORDER BY number DESC LIMIT 1), '') AS name
    FROM one WHERE id IS NOT NULL ORDER BY name`);
});
