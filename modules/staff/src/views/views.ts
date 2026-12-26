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

export const inList = (
  sql: Database["Service"]["sql"],
  { operation, collection }: typeof ViewedList.Type,
) => sql`operation = ${operation} AND collection IS ${collection}`;

const Row = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  asked: Schema.fromJsonString(Schema.JsonObject),
  view: Schema.fromJsonString(Schema.JsonObject),
  names: Schema.fromJsonString(Schema.Array(PermissionSchema)),
  is_counted: Schema.BooleanFromBit,
});

export const listViews = Effect.fnUntraced(function* ({ list }: InputOf<typeof views, "views">) {
  const { open, choose } = yield* Doors;
  yield* open(list);
  const { sql } = yield* Database;
  const { staff } = yield* Call;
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
      const isTheirs = (needed: typeof names) => needed.every((one) => mayDo(staff, one));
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
  const { staff } = yield* Call;
  if (!names.every((one) => mayDo(staff, one)))
    return yield* staffRefusal("not_allowed", forStaff.said("view.notTheirs"));
  const { sql, batch } = yield* Database;
  const [saved] = yield* batch([
    sql`INSERT INTO staff_views
        (id, operation, collection, name, asked, view, names, is_counted, changed_at)
      VALUES (${id}, ${list.operation}, ${list.collection}, ${name}, ${question}, ${look},
        ${JSON.stringify(names)}, ${isCounted ? 1 : 0}, ${yield* Clock.currentTimeMillis})
      ON CONFLICT (id) DO UPDATE SET name = excluded.name, asked = excluded.asked,
        view = excluded.view, names = excluded.names, is_counted = excluded.is_counted,
        changed_at = excluded.changed_at
        WHERE operation = excluded.operation AND collection IS excluded.collection
      RETURNING id`,
  ]).pipe(
    Effect.catchTag("RuleBroken", () =>
      staffRefusal("duplicate", forStaff.said("view.taken"), { fields: ["name"] }),
    ),
  );
  if (!saved.length) return yield* gone();
});

export const deleteView = Effect.fnUntraced(function* ({
  id,
  list,
}: InputOf<typeof views, "delete_view">) {
  yield* (yield* Doors).open(list);
  const { sql, batch } = yield* Database;
  const [deleted] = yield* batch([
    sql`DELETE FROM staff_views WHERE id = ${id} AND ${inList(sql, list)} RETURNING id`,
  ]);
  if (!deleted.length) return yield* gone();
});

/** Somebody deleted it, or it belongs to another list. */
const gone = () => staffRefusal("not_found", forStaff.said("view.gone"));
