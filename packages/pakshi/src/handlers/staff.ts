import type { Needs, Permission } from "@repo/definition";
import { nameWithOwner } from "@repo/definition/wire";

import type { Scope } from "../scope.ts";

/** Whoever pressed the button. */
export interface StaffMember<P extends string = string> {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  /** Whether their role allows this, for a detail that not everybody who may press can see. */
  can(permission: P): boolean;
}

/** An extension writes the names of its own collections, which stand under its ID for the site. */
export function permissionIn({ definition, extension }: Scope, written: string): Permission {
  const [collection = "", verb = ""] = written.split(".");
  const full = nameWithOwner(collection, extension);
  return `${full in definition.collections ? full : collection}.${verb}`;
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
