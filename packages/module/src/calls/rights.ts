import { type Handlers, type Needs, permissionOn, type StaffRights } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import * as Effect from "effect/Effect";

import { staffRefusal } from "../refusal.ts";
import { forStaff } from "../texts/staff/index.ts";
import { Call, type Staff, type StaffAccess } from "./call.ts";
import { asksForCode } from "./codes.ts";
import { neededFor, permissionsOf, type StaffNeeds } from "./contract.ts";

/**
 * What the member of staff may do who caused this, in Studio or with a button of the site. `null` for
 * a visitor, a job and an event.
 */
export const rightsBehind = Effect.map(Call, ({ staff, pressedBy }) => staff ?? pressedBy);

/** Whether they have all of this. `null` is a visitor or a job, which has nothing. */
export const mayDo = (rights: Pick<StaffRights, "permissions"> | null, needs: Needs) =>
  rights !== null && permissionsOf(needs).every((one) => rights.permissions.includes(one));

export const recordActionNeeds = ({ collection, needs }: Handlers["actions"][number]) => [
  permissionOn(collection, "read"),
  ...permissionsOf(needs),
];

/** A single assignment must carry every permission required on its target. */
export const assignedRoles = (staff: StaffAccess | null, directory: string, needs: Needs) =>
  staff?.assignments?.filter((one) => one.directory === directory && mayDo(one, needs)) ?? [];

/** A scoped list or count has to apply the same requirement to its rows. */
export const mayWork = (staff: StaffAccess | null, needs: Needs, directory?: string) =>
  directory === undefined ? mayDo(staff, needs) : assignedRoles(staff, directory, needs).length > 0;

/** Refuses what a member of staff may not do. */
export const checkRights = Effect.fnUntraced(function* (rights: StaffRights, needs: Needs) {
  if (!mayDo(rights, needs)) return yield* staffRefusal("not_allowed", forStaff.said("role"));
  if (permissionsOf(needs).some(asksForCode)) yield* checkSecondStep(rights);
});

/**
 * Refuses if a person is behind this who may not do it, or who still has to send a code for it. A
 * visitor, a job and an event pass, because the business does what they cause.
 */
export const checkPerson = Effect.fnUntraced(function* (needs: Needs) {
  const person = yield* rightsBehind;
  if (person) yield* checkRights(person, needs);
});

interface Asked {
  /** The name of the operation. */
  readonly operation: string;
  readonly needs: StaffNeeds;
  readonly input: Json;
}
/** The same for what an operation needs. */
export const checkNeeds = Effect.fnUntraced(function* (
  staff: Staff,
  asked: Asked,
  directory?: string,
) {
  if (!mayWork(staff, neededFor(asked.needs, asked.input), directory))
    return yield* staffRefusal("not_allowed", forStaff.said("role"));
  if (needsCode(asked)) yield* checkSecondStep(staff);
});

/** Whether an operation asks for a code, by its name or by the permission that it needs. */
export const needsCode = ({ operation, needs, input }: Asked) =>
  asksForCode(operation) || permissionsOf(neededFor(needs, input)).some(asksForCode);

/** Refuses until they send a code. `fields` has "code" if a code from their app is all it takes. */
export const checkSecondStep = Effect.fnUntraced(function* ({
  hasAuthenticator,
  passedSecondStep,
}: StaffRights) {
  if (passedSecondStep) return;
  return yield* hasAuthenticator
    ? staffRefusal("second_step", forStaff.said("code"), { fields: ["code"] })
    : staffRefusal("second_step", forStaff.said("connectApp"));
});

/** Somebody who needs a class or a few orders isn't asked. */
const fewEnough = 20;
/**
 * Asks for a code before a file with many people, orders or payments leaves Studio. An open computer
 * isn't enough for that.
 */
export const checkDownload = Effect.fnUntraced(function* (count: number) {
  const { staff } = yield* Call;
  if (staff && count > fewEnough) yield* checkSecondStep(staff);
});

/** Whether amounts are for them. A site that takes no payments has only prices that everybody reads. */
export const seesAmounts = ({
  staff,
  release,
}: Pick<Call["Service"], "release"> & {
  readonly staff: Pick<StaffRights, "permissions"> | null;
}) => !staff || !release.definition.payments || mayDo(staff, "payments.read");

/** For a field that says in `changeNeeds` what somebody needs to change it. */
export const fieldIsLocked = (name: string, label: string) =>
  staffRefusal("not_allowed", forStaff.said("field", { label }), { fields: [name] });

/** For an amount that came along with a copy, and that nobody can find for whoever doesn't see it. */
export const amountIsUnseen = (name: string, label: string) =>
  staffRefusal("not_allowed", forStaff.said("unseen", { label }), { fields: [name] });
