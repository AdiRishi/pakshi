import type { Permission } from "@repo/definition";
import { PermissionSchema } from "@repo/definition/schema";
import type { InputOf } from "@repo/module/contract";
import { Call, Database, mayDo, Refusal, staffReader, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import type { ViewedList, views } from "../contract/views.ts";
import { forStaff } from "../texts/staff/index.ts";
import { Doors } from "./doors.ts";

const mostLetters = 60;
/** Far more than any table keeps. */
const mostText = 20_000;

export const inList = (sql: Database["Service"]["sql"], { operation, collection }: ViewedList) =>
  sql`operation = ${operation} AND collection IS ${collection}`;

/** What somebody has to be allowed to read to know what a view asks. */
export const Names = Schema.fromJsonString(Schema.Array(PermissionSchema));

const Row = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  asked: Schema.fromJsonString(Schema.JsonObject),
  view: Schema.fromJsonString(Schema.JsonObject),
  names: Names,
  is_counted: Schema.BooleanFromBit,
});

const seesAll = Effect.map(
  Call,
  ({ staff }) =>
    (names: readonly Permission[]) =>
      names.every((one) => mayDo(staff, one)),
);

const gone = () => staffRefusal("not_found", forStaff.said("view.gone"));

const Known = Schema.Struct({ id: Schema.String, name: Schema.String, names: Names });
/** The views of a list that this person may know of. The others don't exist for them. */
const readKnown = Effect.fnUntraced(function* (list: ViewedList) {
  const { sql } = yield* Database;
  const sees = yield* seesAll;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Known,
    execute: () => sql`SELECT id, name, names FROM staff_views WHERE ${inList(sql, list)}`,
  });
  return (yield* read()).filter(({ names }) => sees(names));
});

export const listViews = Effect.fnUntraced(function* ({ list }: InputOf<typeof views, "views">) {
  const { open, choose } = yield* Doors;
  yield* open(list);
  const { sql } = yield* Database;
  const isTheirs = yield* seesAll;
  const reader = yield* staffReader;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Row,
    execute: () => sql`SELECT id, name, asked, view, names, is_counted FROM staff_views
      WHERE ${inList(sql, list)} ORDER BY name COLLATE NOCASE`,
  });
  const all = yield* Effect.forEach(
    yield* read(),
    Effect.fnUntraced(function* ({ id, name, asked, view, names, is_counted }) {
      // What it named when somebody saved it counts too, because its field can be gone by now.
      if (!isTheirs(names)) return [];
      const about = { id, name, isCounted: is_counted };
      const chosen = yield* Effect.result(choose(list.operation, asked));
      if (Result.isSuccess(chosen))
        return isTheirs(chosen.success.names) ? [{ ...about, asked, view, problem: null }] : [];
      return chosen.failure.code === "not_allowed"
        ? []
        : [{ ...about, asked: null, view: null, problem: forStaff.in(reader)("view.broken") }];
    }),
  );
  return all.flat();
});

export const saveView = Effect.fnUntraced(function* ({
  id,
  list,
  asked,
  view,
  isCounted,
  ...input
}: InputOf<typeof views, "save_view">) {
  const { open, choose } = yield* Doors;
  yield* open(list);
  const name = input.name.replaceAll(/[\s\p{Cc}]+/gu, " ").trim();
  if (!name || name.length > mostLetters)
    return yield* staffRefusal("invalid", forStaff.said("view.name", { most: mostLetters }), {
      fields: ["name"],
    });
  const [question, look] = [JSON.stringify(asked), JSON.stringify(view)];
  if (question.length + look.length > mostText)
    return yield* staffRefusal("invalid", forStaff.said("view.long"));
  if ((asked["collection"] ?? null) !== list.collection)
    return yield* new Refusal({
      code: "invalid",
      message: "The view asks for another collection than its list has.",
    });
  const { names } = yield* choose(list.operation, asked);
  if (!(yield* seesAll)(names))
    return yield* staffRefusal("not_allowed", forStaff.said("view.notTheirs"));
  const { sql, batch } = yield* Database;
  const known = yield* readKnown(list);
  const isSame = (one: string) => one.toLocaleLowerCase() === name.toLocaleLowerCase();
  if (known.some((one) => one.id !== id && isSame(one.name)))
    return yield* staffRefusal("duplicate", forStaff.said("view.taken"), { fields: ["name"] });
  const mine = JSON.stringify(known.map((one) => one.id));
  const [saved] = yield* batch([
    sql`INSERT INTO staff_views
        (id, operation, collection, name, asked, view, names, is_counted, changed_at)
      VALUES (${id}, ${list.operation}, ${list.collection}, ${name}, ${question}, ${look},
        ${JSON.stringify(names)}, ${isCounted ? 1 : 0}, ${yield* Clock.currentTimeMillis})
      ON CONFLICT (id) DO UPDATE SET name = excluded.name, asked = excluded.asked,
        view = excluded.view, names = excluded.names, is_counted = excluded.is_counted,
        changed_at = excluded.changed_at
        WHERE id IN (SELECT value FROM json_each(${mine}))
      RETURNING id`,
  ]);
  if (!saved.length) return yield* gone();
});

export const deleteView = Effect.fnUntraced(function* ({
  id,
  list,
}: InputOf<typeof views, "delete_view">) {
  yield* (yield* Doors).open(list);
  if (!(yield* readKnown(list)).some((one) => one.id === id)) return yield* gone();
  const { sql, batch } = yield* Database;
  yield* batch([sql`DELETE FROM staff_views WHERE id = ${id}`]);
});
