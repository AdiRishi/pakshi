import type { OrganizationRole } from "@repo/cloud-contract";

export const organizationRoles = [
  "developer",
  "lead",
] as const satisfies readonly OrganizationRole[];

export const invitationRoles = [...organizationRoles, "administrator", "none"] as const;

export function hasOrganizationRole<M extends { role: string }>(
  member: M,
): member is M & { role: OrganizationRole } {
  return organizationRoles.some((role) => role === member.role);
}
