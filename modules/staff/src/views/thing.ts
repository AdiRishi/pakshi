import { Database, type ReadThing } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { ViewedList } from "../contract/views.ts";
import { forStaff } from "../texts/staff/index.ts";
import { Doors } from "./doors.ts";
import { inList, Names } from "./views.ts";

const readInput = Schema.decodeUnknownOption(
  Schema.Struct({ id: Schema.String, list: ViewedList }),
);

/** A view for the activity log. Its name can be that of a customer, so it is for who sees the view itself. */
export const viewThing: ReadThing<Database | Doors> = Effect.fnUntraced(function* (input) {
  const asked = Option.getOrUndefined(readInput(input));
  if (!asked) return null;
  const { id, list } = asked;
  const needs = yield* (yield* Doors).open(list);
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ name: Schema.String, names: Names }),
    execute: () =>
      sql`SELECT name, names FROM staff_views WHERE id = ${id} AND ${inList(sql, list)}`,
  });
  const [view] = yield* read();
  return view
    ? {
        kind: "view",
        id,
        name: view.name,
        fields: { name: { label: forStaff.said("log.name"), value: view.name } },
        needs: [...(needs ? [needs] : []), ...view.names],
      }
    : null;
});
