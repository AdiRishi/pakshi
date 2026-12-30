import type { RecordOf } from "pakshi";

import { visibleSites } from "../people/people";
import { addressesOf, mainAddressOf } from "../platform";
import { site } from "../site";
import type { Attempt, Change, SiteState } from "./states";

/** The organizations that somebody is in, as `listOrganizations` gives them. */
type Organizations = readonly {
  readonly id: string;
  readonly name: string;
  readonly role: string;
}[];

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

const idsOf = (organizations: Organizations) => organizations.map(({ id }) => id);

export async function readableSites(accountId: string) {
  const visible = await visibleSites(accountId);
  const ids = [...visible].flatMap(([id, actions]) => (actions.has("site.read") ? [id] : []));
  return { visible, ids };
}

export async function siteNavigation(accountId: string, isAdministrator: boolean) {
  const { ids } = await readableSites(accountId);
  const [waiting, readable] = await Promise.all([
    site.system.data.projects.count({ where: { id: { in: ids }, ...needsSomebody } }),
    isAdministrator ? site.system.data.projects.all({ where: { id: { in: ids } } }) : [],
  ]);
  return { waiting, readable: readable.map(({ name }) => name) };
}

const pageSize = 50;

/** The sites of these organizations, whichever changed last is first. */
export async function listSites(
  accountId: string,
  organizations: Organizations,
  {
    isWaiting,
    search,
    organization,
    state,
    cursor,
  }: {
    readonly isWaiting: boolean;
    readonly search: string | null;
    readonly organization: string | null;
    readonly state: SiteState | null;
    readonly cursor: string | null;
  },
) {
  const { visible, ids } = await readableSites(accountId);
  const names = new Map(organizations.map(({ id, name }) => [id, name]));
  const looksAfterAll = organizations.some(({ role }) => role === "administrator");
  const { items, nextCursor, total } = await site.system.data.projects.list({
    where: {
      id: { in: ids },
      organizationId: {
        in:
          organization === null
            ? idsOf(organizations)
            : idsOf(organizations).filter((id) => id === organization),
      },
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
      organization: names.get(project.organizationId) ?? "",
      host: new URL(mainAddressOf(project.name, project.mainDomain)).host,
      studio: addressesOf(project.name).studio,
      stoppedDomain: visible.get(project.id)?.has("domains.read") ? project.stoppedDomain : null,
      last:
        visible.get(project.id)?.has("activity.read") && project.lastDeed
          ? {
              ...project.lastDeed,
              by: nameOf.get(project.lastDeed.by) ?? project.lastDeed.by,
              project: project.name,
            }
          : null,
    })),
    nextCursor,
    total,
  };
}
