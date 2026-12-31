import { permissionsIn } from "@repo/definition";
import { Call, Database, rowsOf, type ReadThing, type Thing } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { StoredAssignment } from "../contract/team.ts";
import { forStaff } from "../texts/staff/index.ts";
import type { Replacement } from "./assignments.ts";
import { describePermission, permissionsOfRole, readRoles } from "./roles.ts";

const Row = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  role: Schema.String,
  getsEmails: Schema.BooleanFromBit,
  hasAuthenticator: Schema.BooleanFromBit,
});
const readInput = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.optionalKey(Schema.String),
    email: Schema.optionalKey(Schema.String),
  }),
);

/** A colleague or an invitation, and whoever asks if the input names nobody. */
export const memberThing: ReadThing<Database, Thing | null> = Effect.fnUntraced(function* (input) {
  const asked = Option.getOrUndefined(readInput(input));
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const email = asked?.email?.trim().toLowerCase() ?? null;
  const id = asked?.id ?? (email === null ? (staff?.id ?? null) : null);
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Row,
    execute: () => sql`SELECT id, name, role, getsEmails,
        coalesce(twoFactorEnabled, 0) AS hasAuthenticator FROM staff_users WHERE id = ${id}
      UNION ALL SELECT id, email, role, 0, 0 FROM staff_invitations
        WHERE id = ${id} OR email = ${email}`,
  });
  const [row] = yield* read();
  if (!row) return null;
  return {
    kind: "member",
    needs: "staff.edit",
    id: row.id,
    name: row.name,
    fields: {
      name: { label: forStaff.said("log.name"), value: row.name },
      role: {
        label: forStaff.said("log.role"),
        value: { $says: (yield* readRoles).get(row.role)?.label ?? row.role },
      },
      getsEmails: {
        label: forStaff.said("log.getsEmails"),
        value: row.getsEmails,
      },
      hasAuthenticator: {
        label: forStaff.said("log.hasAuthenticator"),
        value: row.hasAuthenticator,
      },
    },
  };
});

const readGrant = Schema.decodeUnknownOption(
  Schema.Struct({ id: Schema.String, directory: Schema.String }),
);
const readAssigned = rowsOf(StoredAssignment);

export const assignmentThing: ReadThing<Database> = Effect.fnUntraced(function* (input) {
  const asked = Option.getOrUndefined(readGrant(input));
  if (!asked) return null;
  const { id, directory } = asked;
  const member = yield* memberThing({ id });
  if (!member) return null;
  const { sql } = yield* Database;
  const assigned = yield* readAssigned(sql`SELECT directory, target, role FROM staff_assignments
    WHERE staff_id = ${id} AND directory = ${directory} ORDER BY target`);
  return {
    ...member,
    fields: assignmentFields(assigned),
  };
});

function assignmentFields(assignments: readonly (typeof StoredAssignment.Type)[]) {
  return Object.fromEntries(
    assignments.map(({ directory, target, role }) => [
      JSON.stringify([directory, target]),
      {
        label:
          target === null
            ? forStaff.said("assignments.all", { directory })
            : `${directory}/${target}`,
        value: role,
      },
    ]),
  );
}

export function replacementThing(
  invitation: string,
  email: string,
  role: string,
  { previous, assignments }: typeof Replacement.Type,
): Thing {
  return {
    kind: "member",
    id: invitation,
    name: email,
    needs: "staff.edit",
    fields: {
      previous: { label: forStaff.said("log.previous"), value: previous },
      invitation: { label: forStaff.said("log.invitation"), value: invitation },
      role: { label: forStaff.said("log.role"), value: role },
      ...assignmentFields(assignments),
    },
  };
}

const readRole = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }));

/** A role, with a field for each thing that somebody with it may do. */
export const roleThing: ReadThing<Database> = Effect.fnUntraced(function* (input) {
  const { id } = Option.getOrElse(readRole(input), () => ({ id: "" }));
  const { definition } = (yield* Call).release;
  const roles = yield* readRoles;
  const role = roles.get(id);
  if (!role) return null;
  const can = yield* permissionsOfRole(roles, id);
  return {
    kind: "role",
    needs: "staff.edit",
    id,
    name: role.label,
    fields: Object.fromEntries(
      [...permissionsIn(definition).keys()].map((permission) => [
        permission,
        { label: describePermission(definition, permission), value: can.includes(permission) },
      ]),
    ),
  };
});

export const scopeThing = (release: number, approved: boolean): Thing => ({
  kind: "scope",
  needs: "staff.edit",
  id: String(release),
  name: forStaff.said("review.release", { release }),
  fields: {
    approved: { label: forStaff.said("review.approved"), value: approved },
  },
});
