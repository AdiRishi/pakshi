import { type Handlers, permissionOn } from "@repo/definition";
import { permissionsOf } from "@repo/module/contract";
import { assignedRoles, mayWork, type StaffAccess } from "@repo/module/runtime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { conditionOf } from "../conditions/sql.ts";
import { staffSelection, type Condition } from "../reading/scope.ts";
import { type Collection, storedValue } from "../schema/layout.ts";
import { literal } from "../schema/text.ts";

type Action = Handlers["actions"][number];

/** The site's own buttons for one collection. */
export const actionsOn = ({ name }: Collection, { actions }: Handlers): readonly Action[] =>
  actions.filter(({ collection }) => collection === name);

const required = ({ collection, needs }: Action) => [
  permissionOn(collection, "read"),
  ...permissionsOf(needs),
];

export const allowedActions = (
  collection: Collection,
  handlers: Handlers,
  staff: StaffAccess | null,
) =>
  actionsOn(collection, handlers).filter((action) =>
    collection.staffScope
      ? mayWork(staff, required(action), collection.staffScope.directory)
      : mayWork(staff, action.needs),
  );

export function actionAccess(collection: Collection, action: Action, staff: StaffAccess | null) {
  return staffSelection(collection, "e", staff, required(action));
}

export function actionFits(collection: Collection, action: Action, staff: StaffAccess) {
  const access = actionAccess(collection, action, staff);
  const fits = action.when ? conditionOf(collection, action.when, "e") : "1";
  return { text: `${access.text} AND (${fits})`, values: access.values };
}

/** The list already selects readable rows. Match each fitting action to the role on that row. */
export function recordActions(
  collection: Collection,
  handlers: Handlers,
  staff: StaffAccess | null,
): Condition {
  const actions = allowedActions(collection, handlers, staff);
  const fitting = fittingColumn(collection, actions, "e");
  const scope = collection.staffScope;
  if (!scope || !staff || !actions.length) return { text: fitting, values: [] };
  const grants = actions.flatMap((action) =>
    assignedRoles(staff, scope.directory, required(action)).map(({ role }) => [action.name, role]),
  );
  return {
    text: `(SELECT json_group_array(f.value) FROM json_each(${fitting}) f
      WHERE EXISTS (SELECT 1 FROM staff_assignments a JOIN json_each(?) g ON a.role = g.value ->> 1
        WHERE a.staff_id = ? AND a.directory = ? AND (a.target IS NULL OR a.target = ${storedValue(scope, "e")})
          AND f.value = g.value ->> 0))`,
    values: [JSON.stringify(grants), staff.id, scope.directory],
  };
}

/** Selects which of the actions fit a row of the collection. `alias` is that row. */
export function fittingColumn(collection: Collection, actions: readonly Action[], alias: string) {
  const conditions = actions.flatMap(({ name, when }) =>
    when ? [`WHEN ${literal(name)} THEN ${conditionOf(collection, when, alias)}`] : [],
  );
  const names = literal(JSON.stringify(actions.map(({ name }) => name)));
  if (!conditions.length) return names;
  return `(SELECT json_group_array(value) FROM json_each(${names})
    WHERE CASE value ${conditions.join(" ")} ELSE 1 END)`;
}

const readNames = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)));

/** The names in that column. */
export const fittingIn = (value: string | number | null | undefined): readonly string[] =>
  Option.getOrElse(readNames(value), () => []);
