import { directoriesOf } from "@repo/fields";
import type { InputOf } from "@repo/module/contract";
import { Call, Database, releaseIdentity, rowsOf, staffRefusal, tell } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { type Assignment, StoredAssignment, team } from "../contract/team.ts";
import { forStaff } from "../texts/staff/index.ts";
import { accessChanged, readRoles } from "./roles.ts";
import { signedInOwner } from "./team.ts";

export const Replacement = Schema.fromJsonString(
  Schema.Struct({
    previous: Schema.String,
    revision: Schema.String,
    assignments: Schema.Array(StoredAssignment),
  }),
);
const readReplacement = rowsOf(Schema.Struct({ replacement: Replacement }));
const readRevision = rowsOf(Schema.Struct({ revision: Schema.String }));
const readAssignments = rowsOf(StoredAssignment);
export const stale = () => staffRefusal("condition", forStaff.said("assignments.changed"));

export const pendingReplacement = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const [pending] = yield* readReplacement(sql`SELECT replacement FROM staff_invitations
    WHERE id = ${id} AND expires_at > ${yield* Clock.currentTimeMillis} AND replacement IS NOT NULL`);
  if (!pending) return yield* staffRefusal("not_found", forStaff.said("link.over"));
  return pending.replacement;
});

export const currentRevision = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { release } = yield* Call;
  if ((yield* releaseIdentity("live"))?.number !== release.number) return yield* stale();
  const [access] = yield* readRevision(sql`SELECT access_revision AS revision FROM staff_setup`);
  if (!access) return yield* stale();
  return JSON.stringify([release.number, access.revision]);
});

const hasMember = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const [member] = yield* sql`SELECT 1 FROM staff_users WHERE id = ${id}`;
  return member !== undefined;
});

export const listAssignments = Effect.fnUntraced(function* ({
  id,
}: InputOf<typeof team, "assignments">) {
  yield* signedInOwner;
  const { sql } = yield* Database;
  const revision = yield* currentRevision;
  const directories = directoriesOf((yield* Call).release.definition);
  const assignments = (yield* hasMember(id))
    ? (yield* readAssignments(sql`SELECT directory, target, role
        FROM staff_assignments WHERE staff_id = ${id} ORDER BY directory, target`)).filter(
        ({ directory }) => directories.has(directory),
      )
    : (yield* pendingReplacement(id)).assignments;
  return {
    revision,
    directories: [...directories].map(([directory, collections]) => ({ directory, collections })),
    assignments,
  };
});

const checkAssignments = Effect.fnUntraced(function* (
  revision: string,
  groups: ReadonlyMap<string, readonly (typeof Assignment.Type)[]>,
) {
  if ((yield* currentRevision) !== revision) return yield* stale();
  const directories = directoriesOf((yield* Call).release.definition);
  const roles = yield* readRoles;
  for (const [directory, assignments] of groups) {
    if (!directories.has(directory))
      return yield* staffRefusal("not_found", forStaff.said("partGone"));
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
  }
});

export const checkReplacement = ({
  revision,
  assignments,
}: Pick<typeof Replacement.Type, "revision" | "assignments">) =>
  checkAssignments(
    revision,
    Map.groupBy(assignments, (one) => one.directory),
  );

export const insertAssignments = Effect.fnUntraced(function* (
  id: string,
  assignments: readonly (typeof StoredAssignment.Type)[],
) {
  const { sql } = yield* Database;
  yield* sql`INSERT INTO staff_assignments (staff_id, directory, target, role)
    SELECT ${id}, value ->> 'directory', value ->> 'target', value ->> 'role'
    FROM json_each(${JSON.stringify(assignments)})`;
});

export const saveAssignments = Effect.fnUntraced(function* ({
  id,
  revision,
  directory,
  assignments,
}: InputOf<typeof team, "save_assignments">) {
  yield* signedInOwner;
  if (!(yield* hasMember(id)))
    return yield* staffRefusal("not_found", forStaff.said("member.gone"));
  yield* checkAssignments(revision, new Map([[directory, assignments]]));
  const { sql } = yield* Database;
  yield* sql`DELETE FROM staff_assignments WHERE staff_id = ${id} AND directory = ${directory}`;
  yield* insertAssignments(
    id,
    assignments.map((grant) => ({ directory, ...grant })),
  );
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
