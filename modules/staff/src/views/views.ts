import { permissionOn } from "@repo/definition";
import type { InputOf } from "@repo/module/contract";
import {
  Database,
  isOneOf,
  Named,
  Refusal,
  rowsOf,
  savedReading,
  staffReader,
  staffRefusal,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import type { ViewedList, views } from "../contract/views.ts";
import { forStaff } from "../texts/staff/index.ts";
import { Doors } from "./doors.ts";

const mostLetters = 60;
/** Far more than any table keeps. */
const mostText = 20_000;

export const inList = (sql: Database["Service"]["sql"], { operation, collection }: ViewedList) =>
  sql`operation = ${operation} AND collection IS ${collection}`;

const Row = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  asked: Schema.fromJsonString(Schema.JsonObject),
  view: Schema.fromJsonString(Schema.JsonObject),
  is_counted: Schema.BooleanFromBit,
});
const readRows = rowsOf(Row);

const Needs = Schema.fromJsonString(Schema.Array(Named));
const writeNeeds = Schema.encodeSync(Needs);

const gone = () => staffRefusal("not_found", forStaff.said("view.gone"));

/**
 * The views of a list that this person may know of. The others don't exist for them. `works` is false
 * for one that the list can't answer any more.
 */
const readKnown = Effect.fnUntraced(function* (list: ViewedList) {
  const { choose } = yield* Doors;
  const { sql } = yield* Database;
  const { tables, mayReadAll, isGrantedForView, mayAsk } = yield* savedReading;
  // What it named when somebody saved it counts too, because its field can be gone by now.
  const rows = yield* readRows(sql`WITH ${tables}
    SELECT id, name, asked, view, is_counted FROM staff_views
    WHERE ${inList(sql, list)} AND ${mayReadAll(sql`coalesce(needs, names)`, isGrantedForView)}
    ORDER BY name COLLATE NOCASE`);
  const known = yield* Effect.forEach(
    rows,
    Effect.fnUntraced(function* (row) {
      const chosen = yield* Effect.result(choose(list.operation, row.asked));
      const works = Result.isSuccess(chosen);
      const isTheirs = works ? mayAsk(chosen.success.names) : chosen.failure.code !== "not_allowed";
      return isTheirs ? [{ ...row, works }] : [];
    }),
  );
  return known.flat();
});

export const listViews = Effect.fnUntraced(function* ({ list }: InputOf<typeof views, "views">) {
  yield* (yield* Doors).open(list);
  const reader = yield* staffReader;
  return (yield* readKnown(list)).map(({ id, name, asked, view, is_counted, works }) => ({
    id,
    name,
    isCounted: is_counted,
    ...(works
      ? { asked, view, problem: null }
      : { asked: null, view: null, problem: forStaff.in(reader)("view.broken") }),
  }));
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
  if (!(yield* savedReading).mayAsk(names))
    return yield* staffRefusal("not_allowed", forStaff.said("view.notTheirs"));
  const { sql } = yield* Database;
  const known = yield* readKnown(list);
  const isSame = (one: string) => one.toLocaleLowerCase() === name.toLocaleLowerCase();
  if (known.some((one) => one.id !== id && isSame(one.name)))
    return yield* staffRefusal("duplicate", forStaff.said("view.taken"), { fields: ["name"] });
  const mine = known.map((one) => one.id);
  const permissions = new Set(
    names.map((one) => (typeof one === "string" ? one : permissionOn(one.collection, "read"))),
  );
  const [saved] = yield* sql`INSERT INTO staff_views
        (id, operation, collection, name, asked, view, names, needs, is_counted, changed_at)
      VALUES (${id}, ${list.operation}, ${list.collection}, ${name}, ${question}, ${look},
        ${JSON.stringify([...permissions])}, ${writeNeeds(names)}, ${isCounted ? 1 : 0}, ${yield* Clock.currentTimeMillis})
      ON CONFLICT (id) DO UPDATE SET name = excluded.name, asked = excluded.asked,
        view = excluded.view, names = excluded.names, needs = excluded.needs, is_counted = excluded.is_counted,
        changed_at = excluded.changed_at
        WHERE ${isOneOf(sql, "id", mine)}
      RETURNING id`;
  if (!saved) return yield* gone();
});

export const deleteView = Effect.fnUntraced(function* ({
  id,
  list,
}: InputOf<typeof views, "delete_view">) {
  yield* (yield* Doors).open(list);
  if (!(yield* readKnown(list)).some((one) => one.id === id)) return yield* gone();
  const { sql } = yield* Database;
  yield* sql`DELETE FROM staff_views WHERE id = ${id}`;
});
