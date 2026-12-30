import type { TeamRole } from "@repo/cloud-contract";

export const teamRoles = ["developer", "lead"] as const satisfies readonly TeamRole[];

export const invitationRoles = [...teamRoles, "administrator", "none"] as const;

export function hasTeamRole<M extends { role: string }>(
  member: M,
): member is M & { role: TeamRole } {
  return teamRoles.some((role) => role === member.role);
}
