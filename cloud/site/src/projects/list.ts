import type { RecordOf } from "pakshi";

import { addressesOf, mainAddressOf } from "../platform";
import { site } from "../site";
import type { Attempt, Change, SiteState } from "./states";

/** The teams that somebody is in, as `listTeams` gives them. */
type Teams = readonly { readonly id: string; readonly name: string; readonly role: string }[];

type Project = RecordOf<typeof site.system.data.projects>;
export function stateOf({
  dataGoesAt,
  takenOffline,
  liveBuildId,
}: Pick<Project, "dataGoesAt" | "takenOffline" | "liveBuildId">): SiteState {
  if (dataGoesAt) return "deleted";
  if (takenOffline) return liveBuildId === null ? "paused" : "offline";
  return liveBuildId === null ? "new" : "online";
}

export function attemptOf({
  run,
  refusedBuildId,
  trouble,
}: Pick<Project, "run" | "refusedBuildId" | "trouble">): Attempt | null {
  if (trouble !== null) return "trouble";
  if (run !== null) return "working";
  return refusedBuildId === null ? null : "refused";
}

/** What somebody or Pakshi is doing to a project now, or `null` if nothing runs. */
export function changeOf({
  run,
  dataGoesAt,
  takenOffline,
  restoring,
  wantedBuildId,
  liveBuildId,
}: Pick<
  Project,
  "run" | "dataGoesAt" | "takenOffline" | "restoring" | "wantedBuildId" | "liveBuildId"
>): Change | null {
  if (run === null) return null;
  if (dataGoesAt) return "delete";
  if (takenOffline) return liveBuildId === null ? "pause" : "offline";
  if (restoring !== null) return "restore";
  if (wantedBuildId === null || wantedBuildId === liveBuildId) return "other";
  return liveBuildId === null ? "launch" : "release";
}

/**
 * What waits for somebody, which is all that `remarksOn` and the state can say. A site that is offline on
 * purpose waits for nobody, unless the platform failed at it.
 */
const needsSomebody = {
  dataGoesAt: null,
  or: [
    { trouble: { not: null } },
    { refusedBuildId: { not: null }, takenOffline: false },
    { needsOwner: true, takenOffline: false },
    { cantPay: true, takenOffline: false },
    { stoppedDomain: { not: null }, takenOffline: false },
    { restoring: { not: null }, takenOffline: false },
  ],
} as const;

/** What a site needs besides its state. The page of the site says more about each. */
const remarksOn = ({
  takenOffline,
  needsOwner,
  cantPay,
  stoppedDomain,
  restoring,
}: Pick<Project, "takenOffline" | "needsOwner" | "cantPay" | "stoppedDomain" | "restoring">) => ({
  needsOwner: needsOwner && !takenOffline,
  cantPay: cantPay && !takenOffline,
  stoppedDomain: takenOffline ? null : stoppedDomain,
  isRestoring: restoring !== null && !takenOffline,
});

/** The same as `stateOf`, as far as somebody can ask for it. */
const inState = {
  online: { liveBuildId: { not: null }, takenOffline: false, dataGoesAt: null },
  new: { liveBuildId: null, takenOffline: false, dataGoesAt: null },
  paused: { liveBuildId: null, takenOffline: true, dataGoesAt: null },
  offline: { liveBuildId: { not: null }, takenOffline: true, dataGoesAt: null },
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
    readonly state: SiteState | null;
    readonly cursor: string | null;
  },
) {
  const names = new Map(teams.map(({ id, name }) => [id, name]));
  const looksAfterAll = teams.some(({ role }) => role === "administrator");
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
      attempt: attemptOf(project),
      ...remarksOn(project),
      /** Why it is refused or in trouble. Only an administrator can do something about the second. */
      why: project.refusedBuild?.problem ?? (looksAfterAll ? project.trouble : null),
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
