import { useQueryClient } from "@tanstack/react-query";

import { ask, type Answer } from "../../api.ts";

export const teamQuery = ask("staff.list", {});
export const rolesQuery = ask("staff.roles", {});

export type Team = Answer<"staff.list">;
export type Roles = Answer<"staff.roles">;
export type Role = Roles["roles"][number];
export type Choice = Roles["permissions"][number];

/** Who has a role, by their names. Whoever was invited to it has only an address so far. */
export const peopleWith = (team: Team | undefined, role: string): readonly string[] =>
  team
    ? [
        ...team.members.filter((one) => one.role.id === role).map(({ name }) => name),
        ...team.invitations.filter((one) => one.role.id === role).map(({ email }) => email),
      ]
    : [];

/** The one that can do everything, and that nobody can change. */
export const ownerRole = "owner";

/** Gives a function that reads the team and its roles again. Each shows how many the other has. */
export function useRefreshTeam() {
  const client = useQueryClient();
  return () =>
    Promise.all(
      [teamQuery, rolesQuery].map(({ queryKey }) => client.invalidateQueries({ queryKey })),
    );
}
