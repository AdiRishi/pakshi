import { permissionOn, type SiteDefinition } from "@repo/definition";
import { scopeBindings, scopeChanges, storageKind } from "@repo/fields";
import { Database, mayDo, recordActionNeeds, rowsOf, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { StoredAssignment } from "../contract/team.ts";
import { retainedAssignments } from "./lost.ts";
import { rolePermissions, rolesFor, storedRoles } from "./roles.ts";

const Member = Schema.Struct({ id: Schema.String, role: Schema.String });
const Grant = Schema.Struct({
  ...StoredAssignment.fields,
  id: Schema.String,
  kept: Schema.BooleanFromBit,
});
const readMembers = rowsOf(Member);
const readGrants = rowsOf(Grant);

function accessFor(site: SiteDefinition, roles: ReturnType<typeof rolesFor>) {
  const bindings = scopeBindings(site);
  const permissions = new Map<string, ReturnType<typeof rolePermissions>>();
  const actions = Map.groupBy(site.handlers.actions, (action) => action.collection);
  function rights(collection: string, role: string) {
    const can = permissions.get(role) ?? rolePermissions(site, roles, role);
    permissions.set(role, can);
    const staff = { permissions: can };
    return {
      role,
      read: mayDo(staff, permissionOn(collection, "read")),
      edit:
        mayDo(staff, permissionOn(collection, "edit")) &&
        site.collections[collection]?.staff !== "read",
      publish: mayDo(staff, permissionOn(collection, "publish")),
      actions: (actions.get(collection) ?? [])
        .filter((action) => mayDo(staff, recordActionNeeds(action)))
        .map((action) => action.name)
        .sort(),
    };
  }

  return (
    collection: string,
    member: typeof Member.Type,
    grants: readonly (typeof Grant.Type)[],
  ) => {
    const definition = site.collections[collection];
    if (!definition || storageKind(definition) !== "records" || definition.staff === "hidden")
      return [];
    const binding = bindings.get(collection);
    if (!binding) {
      const access = rights(collection, member.role);
      return access.read ? [{ kind: "site" as const, ...access }] : [];
    }
    return grants.flatMap(({ directory, target, role }) =>
      directory === binding.directory
        ? [{ kind: "assignment" as const, directory, target, ...rights(collection, role) }]
        : [],
    );
  };
}

type Access = ReturnType<ReturnType<typeof accessFor>>;
interface AffectedMember {
  readonly id: string;
  readonly collections: readonly {
    readonly collection: string;
    readonly before: Access;
    readonly after: Access;
  }[];
}

/** Internal review details. Only staff administrators may see the individual grants. */
export const scopeImpact = Effect.fn("staff.scopeImpact")(
  function* (live: SiteDefinition | undefined, next: SiteDefinition) {
    const changes = scopeChanges(live, next);
    const people: AffectedMember[] = [];
    if (!live || (!changes.length && !scopeBindings(next).size))
      return { changes, reviewRequired: false, people };

    const collections = [
      ...new Set([...scopeBindings(next).keys(), ...scopeBindings(live).keys()]),
    ];

    const { sql } = yield* Database;
    const stored = yield* storedRoles;
    const roles = rolesFor(next, stored);
    const previous = accessFor(live, rolesFor(live, stored));
    const current = accessFor(next, roles);
    const keep = retainedAssignments(sql, live, next, roles);
    const grants = yield* readGrants(sql`SELECT staff_id AS id, directory, target, role,
      (${keep}) AS kept FROM staff_assignments ORDER BY staff_id, directory, target`);
    const byMember = Map.groupBy(grants, (grant) => grant.id);
    const siteRoles = changes.some((change) =>
      change.kind === "removed"
        ? !change.retired
        : change.kind === "added" && Object.hasOwn(live.collections, change.after.collection),
    );
    const members = yield* readMembers(sql`SELECT id, role FROM staff_users
      ${siteRoles ? sql`` : sql`WHERE id IN (SELECT staff_id FROM staff_assignments)`} ORDER BY id`);
    const replaced = new Set(
      changes.flatMap((change) => (change.kind === "changed" ? [change.before.collection] : [])),
    );
    for (const member of members) {
      const assigned = byMember.get(member.id) ?? [];
      const retained = assigned.filter((grant) => grant.kept);
      const affected = collections.flatMap((collection) => {
        const before = previous(collection, member, assigned);
        const after = current(collection, member, retained);
        if (Equal.equals(before, after) && !(before.length && replaced.has(collection))) return [];
        return [{ collection, before, after }];
      });
      if (affected.length) people.push({ id: member.id, collections: affected });
    }
    const reviewRequired = people.length > 0 || changes.some((change) => change.kind !== "added");
    return { changes, reviewRequired, people };
  },
  transaction,
  Effect.catchTag("SqlError", Effect.die),
);

export const staffScopeRemarks = Effect.fnUntraced(function* (
  live: SiteDefinition,
  next: SiteDefinition,
) {
  const { changes, people, reviewRequired } = yield* scopeImpact(live, next);
  if (!changes.length && !people.length) return [];
  const count = people.length === 1 ? "1 staff member" : `${people.length} staff members`;
  const review = reviewRequired
    ? "A staff administrator must review this change."
    : "No staff review is required.";
  return [`The change in record access affects ${count}. ${review}`];
});
