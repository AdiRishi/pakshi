import { organizationRoles, type OrganizationRole } from "@repo/cloud-contract/organization-roles";
import { sitePermissions, type SitePermission } from "@repo/cloud-contract/site-permissions";

export const invitationRoles = [...organizationRoles, "administrator", "none"] as const;

export function hasOrganizationRole<M extends { role: string }>(
  member: M,
): member is M & { role: OrganizationRole } {
  return organizationRoles.some((role) => role === member.role);
}

export function hasCurrentPermission<G extends { permission: string }>(
  grant: G,
): grant is G & { permission: SitePermission } {
  return sitePermissions.some((permission) => permission === grant.permission);
}
