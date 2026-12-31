import { queryOptions, useQueryClient } from "@tanstack/react-query";

import { api, ask, type Answer } from "../../api.ts";
import { useMe } from "../../shell/me.ts";

export const teamQuery = ask("staff.list", {});
export const rolesQuery = ask("staff.roles", {});

export type Team = Answer<"staff.list">;
export type Roles = Answer<"staff.roles">;
export type Role = Roles["roles"][number];
export type Choice = Roles["permissions"][number];

const accessKey = "staff.assignments";

/** One answer with the names of what is assigned, so that a page never shows one without the other. */
export const accessQuery = (id: string) =>
  queryOptions({
    queryKey: [accessKey, id],
    queryFn: async () => {
      const access = await api.call("staff.assignments", { id });
      const entries = access.assignments.flatMap(({ directory, target }) =>
        target === null ? [] : [{ collection: directory, id: target }],
      );
      const titles = entries.length ? await api.call("entries.titles", { entries }) : [];
      return { ...access, titles };
    },
  });
export type Access = Answer<"staff.assignments"> & { readonly titles: Answer<"entries.titles"> };

/** The team and role can refresh separately. Only show names for a complete count. */
export function peopleWith(team: Team | undefined, { id, people }: Role) {
  if (!team) return undefined;
  const names = [
    ...team.members.filter((one) => one.role.id === id).map(({ name }) => name),
    ...team.invitations.filter((one) => one.role.id === id).map(({ email }) => email),
  ];
  return names.length === people ? names : undefined;
}

/** The one that can do everything, and that nobody can change. */
export const ownerRole = "owner";

export function otherOwner(team: Team, id: string) {
  const owners = team.members.filter(({ role }) => role.id === ownerRole);
  if (!owners.some((owner) => owner.id === id)) return undefined;
  if (owners.length > 1) return "accepted";
  return team.invitations.some(({ role }) => role.id === ownerRole) ? "pending" : "none";
}

/** Gives a function that reads the team, its roles and assignments again. Each shows some of the others. */
export function useRefreshTeam() {
  const client = useQueryClient();
  return () =>
    Promise.all(
      [teamQuery.queryKey, rolesQuery.queryKey, [accessKey]].map((queryKey) =>
        client.invalidateQueries({ queryKey }),
      ),
    );
}

/** The same after a change to the assignments of one person. */
export function useRefreshAccess(id: string) {
  const client = useQueryClient();
  const refreshTeam = useRefreshTeam();
  const isOwn = useMe().id === id;
  return async () => {
    if (!isOwn) {
      await refreshTeam();
      return;
    }
    // Nothing that they can't open any more may come back from the cache.
    client.removeQueries({ type: "inactive" });
    await client.invalidateQueries();
  };
}
