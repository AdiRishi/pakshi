import { partPermissions, type Needs, type Permission } from "@repo/definition";
import { nameWithOwner } from "@repo/definition/wire";

import type { Scope } from "../scope.ts";

/** The signed-in staff member who requested the action, report or tile. */
export interface StaffMember<P extends string = string> {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  /** Whether their current role grants this permission. */
  can(permission: P): boolean;
}

/** Collection and custom permissions belong to the extension. Built-in permissions stay global. */
export function permissionIn({ definition, extension }: Scope, written: string): Permission {
  const dot = written.indexOf(".");
  if (dot < 0) throw new Error(`"${written}" isn't a permission. Write two words with a dot.`);
  const part = written.slice(0, dot);
  const full = nameWithOwner(part, extension);
  const builtIn = partPermissions.find((one) => one === written);
  if (builtIn && !(full in definition.collections)) return builtIn;
  return `${full}.${written.slice(dot + 1)}`;
}

export const needsIn = (scope: Scope, needs: string | readonly string[]): Needs =>
  needs === "any staff" ? needs : [needs].flat().map((one) => permissionIn(scope, one));

/** What the Runtime says about them, as the site's code reads it. */
export const staffMemberOf = (
  scope: Scope,
  {
    permissions,
    ...staff
  }: { id: string; name: string; email: string; permissions: readonly string[] },
): StaffMember => ({
  ...staff,
  can: (permission) => permissions.includes(permissionIn(scope, permission)),
});
