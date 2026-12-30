import { organizationRoles, type OrganizationRole } from "@repo/cloud-contract/organization-roles";

export const invitationRoles = [...organizationRoles, "administrator", "none"] as const;

export function hasOrganizationRole<M extends { role: string }>(
  member: M,
): member is M & { role: OrganizationRole } {
  return organizationRoles.some((role) => role === member.role);
}
