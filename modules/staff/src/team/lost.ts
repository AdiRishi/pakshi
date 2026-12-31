import { permissionsIn, type SiteDefinition } from "@repo/definition";
import { directoriesOf, scopeBindings } from "@repo/fields";
import {
  Call,
  Database,
  isOneOf,
  releaseIdentity,
  type FindAttention,
  type Noticed,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { SqlClient } from "effect/sql/SqlClient";

import { forStaff } from "../texts/staff/index.ts";
import {
  accessChanged,
  countPeople,
  describePermission,
  readRoles,
  rolesFor,
  storedRoles,
} from "./roles.ts";

export function retainedAssignments(
  sql: SqlClient,
  before: SiteDefinition | undefined,
  site: SiteDefinition,
  nextRoles: ReturnType<typeof rolesFor>,
) {
  const previous = before && directoriesOf(before);
  const kept = [...directoriesOf(site).keys()].filter((name) => previous?.has(name));
  const directories = isOneOf(sql, "directory", kept);
  const roles = isOneOf(sql, "role", [...nextRoles.keys()]);
  // A site role can hide a more powerful starter role with the same ID.
  const removed = Object.keys(before?.roles ?? {}).filter(
    (id) => !Object.hasOwn(site.roles ?? {}, id),
  );
  const removedRole = isOneOf(sql, "role", removed);
  return sql`${directories} AND ${roles}
    AND (NOT ${removedRole} OR role IN (SELECT id FROM staff_roles))`;
}

/**
 * Takes out of the stored roles what this release doesn't have. If a later one has a collection of the
 * same name, that is another one, and nobody may read it because of the first.
 */
export const forgetPermissions = Effect.fnUntraced(function* (
  site: SiteDefinition,
  before: SiteDefinition | undefined,
) {
  const { sql } = yield* Database;
  if (
    before &&
    (yield* Effect.orDie(releaseIdentity("live")))?.number === (yield* Call).release.number
  )
    return [];
  const bindings = [...scopeBindings(site).values()];
  const known = isOneOf(sql, "value", [...permissionsIn(site).keys()]);
  const nextRoles = rolesFor(site, yield* Effect.orDie(storedRoles));
  const keep = retainedAssignments(sql, before, site, nextRoles);
  return [
    accessChanged(sql),
    sql<object>`DELETE FROM staff_scope_reviews`,
    sql<object>`DELETE FROM staff_active_scopes`,
    sql<object>`INSERT INTO staff_active_scopes (collection, key, directory)
      SELECT value ->> 'collection', value ->> 'key', value ->> 'directory'
      FROM json_each(${JSON.stringify(bindings)})`,
    sql<object>`DELETE FROM staff_assignments WHERE NOT (${keep})`,
    sql<object>`UPDATE staff_roles SET
      can = (SELECT json_group_array(value) FROM json_each(can) WHERE ${known}),
      lost = (SELECT json_group_array(value) FROM (
        SELECT value FROM json_each(coalesce(lost, '[]'))
        UNION SELECT value FROM json_each(can) WHERE NOT ${known}))
      WHERE EXISTS (SELECT 1 FROM json_each(can) WHERE NOT ${known})`,
  ];
});

export const findRoleProblems: FindAttention<Database> = Effect.gen(function* () {
  const { definition } = (yield* Call).release;
  const roles = yield* readRoles;
  const problems: Noticed[] = [];
  for (const [id, { people, invitations }] of yield* countPeople) {
    if (roles.has(id)) continue;
    const members = people - invitations;
    const detail = [];
    if (members) detail.push(forStaff.said("role.reassign", { count: members }));
    if (invitations) detail.push(forStaff.said("role.reinvite", { count: invitations }));
    problems.push({
      needs: "staff.edit",
      section: "problem",
      title: forStaff.said("role.unavailable", { id }),
      detail,
      count: people,
      at: null,
      by: null,
      opens: { place: "team" },
    });
  }
  for (const { label, lost } of roles.values()) {
    if (!lost?.length) continue;
    const rights = {
      all: lost.map((one) =>
        forStaff.said("quoted", { name: describePermission(definition, one) }),
      ),
    };
    problems.push({
      needs: "staff.edit",
      section: "problem",
      title: forStaff.said("role.lost", { label }),
      detail: forStaff.said("role.lostWhy", { rights }),
      count: null,
      at: null,
      by: null,
      opens: null,
    });
  }
  return problems.slice(0, 10);
});
