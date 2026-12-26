import type { RecordOf } from "pakshi";

import { addressesOf, mainAddressOf } from "../platform";
import { site } from "../site";
import type { AskedState, SiteState } from "./states";

/** The teams that somebody is in, as `listTeams` gives them. */
type Teams = readonly { readonly id: string; readonly name: string; readonly role: string }[];

type Project = RecordOf<typeof site.system.data.projects>;
export function stateOf({
  dataGoesAt,
  takenOffline,
  run,
  refusedBuildId,
  trouble,
  liveBuildId,
}: Pick<
  Project,
  "dataGoesAt" | "takenOffline" | "run" | "refusedBuildId" | "trouble" | "liveBuildId"
>): SiteState {
  if (dataGoesAt) return "deleted";
  if (takenOffline) return "offline";
  if (trouble !== null) return "trouble";
  if (run !== null) return "working";
  if (refusedBuildId !== null) return "refused";
  return liveBuildId === null ? "new" : "online";
}

/** What waits for somebody: a refused deployment, trouble with the platform, a Studio without an owner. */
const needsSomebody = {
  dataGoesAt: null,
  or: [
    { refusedBuildId: { not: null }, takenOffline: false },
    { trouble: { not: null } },
    { needsOwner: true },
  ],
} as const;

/** The same as `stateOf`, as far as somebody can ask for it. */
const inState = {
  online: { liveBuildId: { not: null }, takenOffline: false, dataGoesAt: null },
  new: { liveBuildId: null, takenOffline: false, dataGoesAt: null },
  offline: { takenOffline: true, dataGoesAt: null },
  deleted: { dataGoesAt: { not: null } },
} as const;

const idsOf = (teams: Teams) => teams.map(({ id }) => id);

export const countWaiting = (teams: Teams) =>
  site.system.data.projects.count({ where: { teamId: { in: idsOf(teams) }, ...needsSomebody } });

const pageSize = 50;

/** The sites of these teams, whichever changed last is first. */
export async function listSites(
  teams: Teams,
  {
    isWaiting,
    search,
    team,
    state,
    cursor,
  }: {
    readonly isWaiting: boolean;
    readonly search: string | null;
    readonly team: string | null;
    readonly state: AskedState | null;
    readonly cursor: string | null;
  },
) {
  const names = new Map(teams.map(({ id, name }) => [id, name]));
  const { items, nextCursor, total } = await site.system.data.projects.list({
    where: {
      teamId: { in: team === null ? idsOf(teams) : idsOf(teams).filter((id) => id === team) },
      ...(isWaiting && needsSomebody),
      ...(state && inState[state]),
      ...(search !== null && { name: { contains: search.trim().toLowerCase() } }),
    },
    include: { mainDomain: true, refusedBuild: true, lastDeed: true },
    orderBy: { changedAt: "desc" },
    limit: pageSize,
    total: true,
    ...(cursor !== null && { cursor }),
  });
  const changedBy = new Set(items.flatMap(({ lastDeed }) => (lastDeed ? [lastDeed.by] : [])));
  const people = await Array.fromAsync(
    site.system.accounts.all({ where: { email: { in: [...changedBy] } } }),
  );
  const nameOf = new Map(people.map(({ email, name }) => [email, name]));
  return {
    items: items.map((project) => ({
      id: project.id,
      name: project.name,
      state: stateOf(project),
      needsOwner: project.needsOwner,
      why: project.refusedBuild?.problem ?? null,
      team: names.get(project.teamId) ?? "",
      host: new URL(mainAddressOf(project.name, project.mainDomain)).host,
      studio: addressesOf(project.name).studio,
      last: project.lastDeed && {
        ...project.lastDeed,
        by: nameOf.get(project.lastDeed.by) ?? project.lastDeed.by,
        project: project.name,
      },
    })),
    nextCursor,
    total,
  };
}
