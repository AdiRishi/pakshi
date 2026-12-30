export const organizationRoles = ["member", "owner"] as const;
export type OrganizationRole = (typeof organizationRoles)[number];
