import { labelOf } from "@repo/definition";
import { SaidSchema } from "@repo/definition/schema";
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
import { visibleActivity } from "./visible.ts";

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
  may_read: Schema.BooleanFromBit,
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
  const { staff, release } = yield* Call;
  const reader = yield* staffReader;
  const valueFor = (value: KeptValue) =>
    value instanceof Object && "$says" in value ? write(value.$says, reader) : value;
  const { limit, cursor, total: counts, ...asked } = input;
  const { thing, together, line, kinds, from, until } = asked;
  const { tables, inherited, omitChange } = yield* visibleActivity;
  const [prefix, bindings] = tables.compile();
  const words = (input.search ?? "").split(/\s+/u).filter(Boolean);
  const wanted = sql.and([
    // What somebody did to many at once is one line, until somebody asks for one thing or for all of it.
    thing || together !== undefined || line !== undefined
      ? sql`1`
      : sql`(together IS NULL OR number = (SELECT max(number) FROM activity others
          WHERE others.together = activity.together))`,
    ...(together === undefined ? [] : [sql`together = ${together}`]),
    ...(input.staff === undefined ? [] : [sql`staff_id = ${input.staff}`]),
    ...(kinds ? [sql.in("kind", kinds)] : []),
    ...(line === undefined ? [] : [sql`id = ${line}`]),
    ...(thing
      ? [
          sql`kind = ${thing.kind} AND collection IS ${thing.collection} AND thing_id = ${thing.id}
            AND may_read`,
        ]
      : []),
    ...(from === undefined ? [] : [sql`at >= ${from}`]),
    ...(until === undefined ? [] : [sql`at < ${until}`]),
    ...words.slice(0, mostWords).map(
      // SQLite makes both of them small, because it does that to fewer letters than JavaScript.
      (word) => sql`(instr(lower(coalesce(staff_name, '')), lower(${word})) > 0 OR (may_read
        AND instr(lower(coalesce(json_extract(shown_name, '$'), '')), lower(${word})) > 0))`,
    ),
  ]);
  const [text, values] = sql`${wanted}`.compile();
  const { rows, nextCursor, total, seen } = yield* readPage({
    with: { text: prefix, values: bindings },
    columns: `id, at, staff_id, staff_name, operation, did, note, by_button, kind, collection, thing_id, shown_name AS thing_name,
      may_read, shown_changes AS changes, has_failed, together, iif(together IS NULL, 1, (SELECT count(*)
        FROM activity others WHERE others.together = activity.together)) AS as_many,
      coalesce((SELECT later.is_gone FROM activity later WHERE later.kind = activity.kind
        AND later.collection IS activity.collection AND later.thing_id = activity.thing_id
        ORDER BY later.number DESC LIMIT 1), 0) AS is_gone`,
    from: "activity",
    where: { text, values },
    order: [{ value: "number", is: "number", direction: "desc" }],
    limit: yield* checkLimit(limit),
    cursor,
    total: counts,
    list: ["activity", JSON.stringify(asked)],
  });
  return {
    items: (yield* readLines(rows)).map((line) => {
      const mayRead = line.may_read;
      const thing: Said =
        line.thing_name ??
        (line.kind === "entry" &&
        line.collection &&
        !line.is_gone &&
        inherited?.includes(line.collection)
          ? labelOf(line.collection, release.definition.collections[line.collection] ?? {})
          : whatIsGone(line));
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
              .filter(
                ({ needs, name }) =>
                  (needs === undefined || mayDo(staff, needs)) &&
                  !omitChange?.(line.kind, name, line.collection),
              )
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

/** Step between staff IDs in the index and use each person's latest visible name. */
export const peopleInActivity = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { tables } = yield* visibleActivity;
  return yield* readPeople(sql`WITH RECURSIVE ${tables}, one (id) AS (
      SELECT min(staff_id) FROM activity
      UNION ALL SELECT (SELECT min(staff_id) FROM activity WHERE staff_id > one.id)
        FROM one WHERE one.id IS NOT NULL)
    SELECT id, coalesce((SELECT staff_name FROM activity
      WHERE staff_id = one.id ORDER BY number DESC LIMIT 1), '') AS name
    FROM one WHERE id IS NOT NULL ORDER BY name`);
});
