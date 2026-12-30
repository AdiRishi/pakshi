import type { SiteDefinition } from "@repo/definition";
import type { InputOf } from "@repo/module/contract";
import { Call, Database, releaseIdentity, rowsOf, staffRefusal, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ownerRole } from "../contract/role.ts";
import { StoredAssignment, team } from "../contract/team.ts";
import { forStaff } from "../texts/staff/index.ts";
import { accessChanged, readRoles } from "./roles.ts";
import { signedInStaff } from "./team.ts";

export function directoriesOf(site: SiteDefinition) {
  const directories = new Map<string, string[]>();
  for (const [name, { staffScope, fields }] of Object.entries(site.collections)) {
    if (staffScope === undefined) continue;
    const field = fields[staffScope];
    if (field?.kind !== "reference") continue;
    const collections = directories.get(field.to) ?? [];
    collections.push(name);
    directories.set(field.to, collections);
  }
  return directories;
}

const readRevision = rowsOf(Schema.Struct({ revision: Schema.String }));
const readAssignments = rowsOf(StoredAssignment);
const stale = () => staffRefusal("condition", forStaff.said("assignments.changed"));

const currentAccess = Effect.fnUntraced(function* (id: string) {
  const staff = yield* signedInStaff;
  const { sql } = yield* Database;
  const [admin] =
    yield* sql`SELECT 1 FROM staff_users WHERE id = ${staff.id} AND role = ${ownerRole}`;
  if (!admin) return yield* staffRefusal("not_allowed", forStaff.said("role.onlyOwner"));
  const { release } = yield* Call;
  if ((yield* releaseIdentity("live"))?.number !== release.number) return yield* stale();
  const [access] = yield* readRevision(sql`SELECT access_revision AS revision FROM staff_setup
    WHERE EXISTS (SELECT 1 FROM staff_users WHERE id = ${id})`);
  if (!access) return yield* staffRefusal("not_found", forStaff.said("member.gone"));
  return { revision: access.revision, directories: directoriesOf(release.definition) };
});

export const listAssignments = Effect.fnUntraced(function* ({
  id,
}: InputOf<typeof team, "assignments">) {
  const { sql } = yield* Database;
  const { revision, directories } = yield* currentAccess(id);
  const assignments = yield* readAssignments(sql`SELECT directory, target, role
    FROM staff_assignments WHERE staff_id = ${id} ORDER BY directory, target`);
  return {
    revision,
    directories: [...directories].map(([directory, collections]) => ({ directory, collections })),
    assignments: assignments.filter(({ directory }) => directories.has(directory)),
  };
});

export const saveAssignments = Effect.fnUntraced(function* ({
  id,
  revision,
  directory,
  assignments,
}: InputOf<typeof team, "save_assignments">) {
  const current = yield* currentAccess(id);
  if (current.revision !== revision) return yield* stale();
  if (!current.directories.has(directory))
    return yield* staffRefusal("not_found", forStaff.said("partGone"));
  const roles = yield* readRoles;
  const ids = new Set<string>();
  for (const { target, role } of assignments) {
    if (!roles.has(role)) return yield* staffRefusal("not_found", forStaff.said("role.gone"));
    if (target === null) {
      if (assignments.length > 1)
        return yield* staffRefusal("invalid", forStaff.said("assignments.exclusive"));
    } else {
      if (ids.has(target))
        return yield* staffRefusal("duplicate", forStaff.said("assignments.duplicate"));
      ids.add(target);
    }
  }
  if (ids.size) {
    const answers = yield* tell(team, "targets", { directory, ids: [...ids] });
    if (!answers.length || !answers.every(Boolean))
      return yield* staffRefusal("not_found", forStaff.said("assignments.missing"));
  }
  const { sql } = yield* Database;
  yield* sql`DELETE FROM staff_assignments WHERE staff_id = ${id} AND directory = ${directory}`;
  yield* sql`INSERT INTO staff_assignments (staff_id, directory, target, role)
    SELECT ${id}, ${directory}, value ->> 'target', value ->> 'role'
    FROM json_each(${JSON.stringify(assignments)})`;
  yield* accessChanged(sql);
});

export const refuseAssigned = Effect.fnUntraced(function* ({
  records,
}: {
  readonly records: readonly { readonly collection: string; readonly id: string }[];
}) {
  const { sql } = yield* Database;
  const [used] = yield* sql`SELECT 1 FROM json_each(${JSON.stringify(records)}) removed
    CROSS JOIN staff_assignments ON directory = removed.value ->> 'collection'
      AND target = removed.value ->> 'id' LIMIT 1`;
  if (used) return yield* staffRefusal("in_use", forStaff.said("assignments.inUse"));
});
