import { Database, Named, type ReadThing, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { ViewedList } from "../contract/views.ts";
import { forStaff } from "../texts/staff/index.ts";
import { Doors } from "./doors.ts";
import { inList } from "./views.ts";

const readInput = Schema.decodeUnknownOption(
  Schema.Struct({ id: Schema.String, list: ViewedList }),
);

const readViews = rowsOf(
  Schema.Struct({ name: Schema.String, names: Schema.fromJsonString(Schema.Array(Named)) }),
);

/** A view for the activity log. Its name can be that of a customer, so it is for who sees the view itself. */
export const viewThing: ReadThing<Database | Doors> = Effect.fnUntraced(function* (input) {
  const asked = Option.getOrUndefined(readInput(input));
  if (!asked) return null;
  const { id, list } = asked;
  const needed = yield* (yield* Doors).open(list);
  const { sql } = yield* Database;
  const [view] = yield* readViews(sql`SELECT name, coalesce(needs, names) AS names
    FROM staff_views WHERE id = ${id} AND ${inList(sql, list)}`);
  return view
    ? {
        kind: "view",
        id,
        name: view.name,
        fields: { name: { label: forStaff.said("log.name"), value: view.name } },
        needs: list.collection === null && needed ? needed : "any staff",
        names: [
          ...(list.collection === null ? [] : [{ collection: list.collection }]),
          ...view.names,
        ],
      }
    : null;
});
