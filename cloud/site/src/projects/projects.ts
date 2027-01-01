import {
  OrganizationOwnerNeeded,
  NoProject,
  NotNow,
  type ProjectStatus,
  Refused,
} from "@repo/cloud-contract";
import { refuseProjectName } from "@repo/cloud-contract/project-name";
import { placeNames, type Place } from "@repo/definition/hosting";
import { protectedOperations } from "@repo/definition/wire";
import type { BuildManifest } from "@repo/deploy/shared";
import { currentOption, type RecordOf } from "pakshi";

import { noticesFor } from "../data/notices";
import { failWith } from "../data/refusals";
import { readLastRewind } from "../data/rewinds";
import { noted, noteIn } from "../deeds/note";
import { runtimeFor } from "../installation/runtimes";
import { can, handOut, visibleSites, onlyWith, type Asked } from "../people/people";
import type { By } from "../people/save";
import { addressesOf, foundIn, limitTo, mainAddressOf, openPlatform } from "../platform";
import { site } from "../site";
import { admitSite } from "./admission";
import { beginOwnership } from "./ownership";
import { listPreviews } from "./previews";
import { isOffline } from "./record";
import { commitOf, findKept, listNeededBuilds, listReleases } from "./releases";

export type Project = Pick<
  RecordOf<typeof site.system.data.projects>,
  "id" | "name" | "organizationId"
>;

const isTaken = (name: string) =>
  new Refused({
    reason: `The name "${name}" is taken, or a deleted project had it. Choose another one.`,
  });

/** The caller has checked that this person owns the organization. */
export async function addProject(
  { id: organizationId, actor, right }: { readonly id: string } & By,
  name: string,
  visitors: Place | null,
) {
  const reason = refuseProjectName(name);
  if (reason !== null) throw new Refused({ reason });
  await limitTo(20, "new-project", organizationId);
  // After a restore of this site, Cloudflare knows names that aren't in its records.
  if (foundIn(await openPlatform().isNameTaken(name)).isTaken) throw isTaken(name);
  return await admitSite(organizationId, false, (guard) =>
    site.system.batch(
      (data) => {
        guard(data);
        onlyWith(data, right);
        const since = site.now();
        const owner = { organizationId, ownership: 0 };
        const id = data.projects.create({
          ...owner,
          name,
          visitors,
          staffCheckedAt: since,
        });
        beginOwnership(data, { id, ...owner }, since);
        noteIn(data, actor, { what: "site.made", project: { id, name, organizationId } });
        return id;
      },
      { ifAccountsActive: [{ id: actor.accountId }] },
    ),
  )
    .catch(failWith(() => isTaken(name), "duplicate"))
    .catch(failWith(() => new OrganizationOwnerNeeded(), "condition", "not_found"));
}

export async function listProjects(accountId: string) {
  const sites = await visibleSites(accountId);
  const projects = site.system.data.projects.all({
    where: { id: { in: [...sites.keys()] } },
    orderBy: { name: "asc" },
  });
  return Array.fromAsync(projects, ({ name }) => ({ name }));
}

/** So many earlier ones does the command show. */
const shownReleases = 10;

/** What `pakshi status` says. The page of a site has its releases elsewhere. */
export async function readStatus(project: Asked): Promise<ProjectStatus> {
  if (project.credential && "login" in project.credential && project.credential.scoped) {
    const [status, previews] = await Promise.all([
      siteStatus(project),
      can(project, "previews.read") ? listPreviews(project) : [],
    ]);
    return {
      name: status.name,
      address: status.address,
      studio: status.studio,
      visitors: status.visitors,
      dataGoesAt: status.dataGoesAt,
      live: status.live,
      working: status.working,
      refused: status.refused,
      restoring: status.restoring,
      missingKeys: status.missingKeys,
      takenOffline: status.takenOffline && { by: null, why: null },
      rewind: null,
      previews,
      notices: [],
      earlier: [],
    };
  }
  const [status, previews, { items }, isKept] = await Promise.all([
    siteStatus(project),
    can(project, "previews.read") ? listPreviews(project) : [],
    can(project, "releases.read") ? listReleases(project.id) : { items: [] },
    findKept(project),
  ]);
  return {
    ...status,
    previews,
    earlier: items
      .filter(({ isLive, build }) => !isLive && isKept?.(build))
      .slice(0, shownReleases)
      .map(({ number, at, by, deployKey }) => ({
        release: number,
        since: at,
        by: deployKey === null ? by : `deploy key ${deployKey}`,
      })),
  };
}

export async function siteStatus(project: Asked) {
  const status = await readState(project, can(project, "data.rewind"));
  return {
    ...status,
    missingKeys: can(project, "secrets.read") ? status.missingKeys : [],
    takenOffline: can(project, "activity.read")
      ? status.takenOffline
      : status.takenOffline && { by: null, why: null },
  };
}

export async function readState({ id, name }: Pick<Project, "id" | "name">, showRewind = false) {
  const [project, rewind, { items: releases }] = await Promise.all([
    site.system.data.projects.get({ id }, { include: { refusedBuild: true, mainDomain: true } }),
    showRewind ? readLastRewind(id) : null,
    listReleases(id),
  ]);
  if (!project) throw new NoProject({ project: name });
  const { refusedBuild } = project;
  const live = releases.find(({ isLive }) => isLive);
  return {
    name,
    address: mainAddressOf(name, project.mainDomain),
    studio: addressesOf(name).studio,
    visitors: currentOption(placeNames, project.visitors) ?? null,
    takenOffline: project.takenOffline ? { by: project.offlineBy, why: project.offlineWhy } : null,
    dataGoesAt: project.dataGoesAt,
    live: live
      ? {
          release: live.number,
          build: live.build,
          since: live.at,
          hasSource: live.hasSource,
          commit: live.commit,
        }
      : null,
    working: project.run === null ? null : (project.step ?? "Waiting to start"),
    refused: refusedBuild?.problem
      ? { build: refusedBuild.hash, commit: commitOf(refusedBuild), reason: refusedBuild.problem }
      : null,
    restoring: project.restoring !== null,
    rewind,
    notices: noticesFor({
      restoring: project.restoring,
      isWorking: project.run !== null,
      isOffline: isOffline(project),
      rewind,
    }),
    missingKeys: (project.missingKeys ?? []).map(({ company, name }) => ({ company, name })),
  };
}

/** The record of a project, unless it is offline for a reason of its own. Then nobody changes it. */
export async function openToChange({ id, name }: Project) {
  const project = await site.system.data.projects.get(
    { id },
    {
      include: { liveBuild: true, refusedBuild: true },
    },
  );
  if (!project) throw new NoProject({ project: name });
  if (project.dataGoesAt)
    throw new Refused({
      reason: `${name} is deleted, and its data goes soon. Someone with permission to delete the site can restore it at ${site.url(`/sites/${name}`)}.`,
    });
  if (project.takenOffline)
    throw new Refused({
      reason:
        project.liveBuildId === null
          ? `Deployments of ${name} are paused, so nothing in it can be changed. Someone with permission to manage availability can resume them at ${site.url(`/sites/${name}`)}.`
          : `${name} was taken offline, so nothing in it can be changed. Someone with permission to manage availability can put it online again at ${site.url(`/sites/${name}`)}.`,
    });
  return project;
}

export interface BuildTaken {
  readonly build: string;
  /** What it was built from, if that was saved. */
  readonly commit?: string | undefined;
}

/** An offer establishes that the compiled files are present. Each source keeps its own record. */
export async function findBuild({ id: projectId, name }: Project, taken: BuildTaken) {
  const { build: hash, commit } = taken;
  const build = await site.system.data.builds.get({ projectId, hash, source: "unavailable" });
  if (!build)
    throw new Refused({
      reason: `${name} has no build ${hash}. \`npx pakshi deploy\` uploads one.`,
    });
  if (commit === undefined) return build;
  return site.system.data.builds.upsert(
    { projectId, hash, source: commit },
    { format: build.format, turnstile: build.turnstile },
  );
}

/**
 * Which files of a build the platform doesn't have yet. `manifest` is that of `packBuild`. Once
 * nothing is missing, the project has the build, and `deploy` takes it.
 */
export async function offerBuild(project: Project, manifest: BuildManifest) {
  // The platform makes room for new builds, and it can't tell which one an offline site has to keep.
  await openToChange(project);
  await limitTo(120, "offer", project.id);
  const { build, missing } = foundIn(
    await openPlatform().offerBuild(project, manifest, await listNeededBuilds(project.id)),
  );
  if (!missing.length)
    await site.system.data.builds.upsert(
      { projectId: project.id, hash: build, source: "unavailable" },
      {
        format: manifest.definition.format,
        turnstile: protectedOperations(manifest.definition).map((operation) => ({ operation })),
      },
    );
  return { build, missing: missing.map(({ hash }) => hash) };
}

/** Takes one of the files that `offerBuild` missed. */
export async function uploadFile(
  { id, name }: Project,
  build: string,
  file: { readonly hash: string; readonly body: ReadableStream },
) {
  foundIn(await openPlatform().uploadFile({ id, name }, build, file));
}

/** What a deployment of a build would do. `manifest` is that of `packBuild`. */
export async function planDeployment(asked: Project, manifest: BuildManifest) {
  const project = await openToChange(asked);
  await limitTo(5, "plan", asked.id, "minute");
  await limitTo(60, "plan", asked.id);
  return foundIn(await openPlatform().planDeployment(asked, manifest, await runtimeFor(project)));
}

/**
 * What Pakshi has given up in the project's live site. `null` if nobody can say at the moment, because
 * whoever wants to know what is live gets that all the same.
 */
export async function findProblems(project: Project) {
  try {
    await limitTo(10, "problems", project.id, "minute");
    const { problems } = foundIn(await openPlatform().findGivenUp(project));
    return { problems };
  } catch (error) {
    if (error instanceof Refused || error instanceof NotNow) return { problems: null };
    throw error;
  }
}

/** For somebody who tries the project's site with an account, before its emails can bring a code. */
export async function linkForAccount(project: Asked, email: string) {
  await openToChange(project);
  await limitTo(10, "sign-in-link", project.id, "minute");
  await limitTo(60, "sign-in-link", project.id);
  const { url, expiresAt } = await noted(project, { what: "site.sign_in_link", about: email }, () =>
    handOut(project, async () => foundIn(await openPlatform().linkForAccount(project, email))),
  );
  return { url, expiresAt: new Date(expiresAt) };
}
