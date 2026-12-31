import { permissionOn, type PressedBy } from "@repo/definition";
import { directoriesOf } from "@repo/fields";
import { permissionsOf } from "@repo/module/contract";
import {
  asksForCode,
  Call,
  checkRights,
  checkSecondStep,
  Database,
  onlyRefusals,
  staffRefusal,
  type StaffAccess,
} from "@repo/module/runtime";
import { actionInitiator } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";

import { visible } from "../reading/rows.ts";
import { Collections } from "../schema/collections.ts";
import { storedValue } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { forStaff } from "../texts/staff/index.ts";
import { actionAccess, actionFits, actionsOn } from "./actions.ts";

type RecordPressed = NonNullable<PressedBy["record"]>;

const gone = () => staffRefusal("not_found", forStaff.said("gone"));

/** The assignment revision in the selection also guards the gap before the write transaction. */
export const checkAction = Effect.fnUntraced(function* (
  record: RecordPressed,
  member: StaffAccess,
  reads = false,
) {
  const collection = (yield* Collections.all).get(record.collection);
  if (!collection) return yield* gone();
  const { handlers } = (yield* Call).release.definition;
  const action = actionsOn(collection, handlers).find((one) => one.name === record.action);
  const { staffScope } = collection;
  const { scope } = record;
  if (!staffScope && !scope) {
    if (!record.needs && !action) return yield* gone();
    return yield* checkRights(member, [
      permissionOn(collection.name, "read"),
      ...(record.needs ?? []),
      ...permissionsOf(action?.needs ?? []),
    ]);
  }
  if (
    !action ||
    !scope ||
    !staffScope ||
    scope.directory !== staffScope.directory ||
    scope.key !== staffScope.key
  )
    return yield* gone();

  const { sql } = yield* Database;
  // The action's own update can change both its version and whether the button still fits.
  const access = reads
    ? actionAccess(collection, action, member)
    : actionFits(collection, action, member);
  const [found] = yield* sql.unsafe(
    `SELECT 1 FROM ${identifier(collection.table)} e
      WHERE e.id = ? AND ${storedValue(staffScope, "e")} = ?
        AND ${visible(collection, "e")} AND ${access.text}${reads ? "" : " AND e.version = ?"}`,
    [record.id, scope.target, ...access.values, ...(reads ? [] : [scope.version])],
  );
  if (!found) return yield* gone();
  if (permissionsOf(action.needs).some(asksForCode)) yield* checkSecondStep(member);
});

/** Only the site binding can return a press. Rebuild its authority for each call and workflow step. */
export const actionCaller = Effect.fnUntraced(function* (operation: string, reads: boolean) {
  const call = yield* Call;
  const { pressedBy } = call;
  const record = pressedBy?.record;
  if (!pressedBy || operation === "workflows.failed") return call;
  if (!record && (!reads || !directoriesOf(call.release.definition).size)) return call;
  if (record && !record.action) {
    if (record.scope || call.release.definition.collections[record.collection]?.staffScope)
      return yield* gone();
    return call;
  }
  const initiator = {
    ...(yield* actionInitiator(pressedBy.id)),
    passedSecondStep: pressedBy.passedSecondStep,
    hasAuthenticator: pressedBy.hasAuthenticator,
  };
  if (record) yield* checkAction(record, initiator, reads);
  // A scoped action can commit durable intent with its conditional write.
  if (record?.scope && !reads && operation !== "data.write")
    return yield* staffRefusal("not_allowed", forStaff.said("onlySite"));
  const permissions = pressedBy.permissions.filter((one) => initiator.permissions.includes(one));
  return { ...call, initiator, pressedBy: { ...pressedBy, permissions } };
}, onlyRefusals);
