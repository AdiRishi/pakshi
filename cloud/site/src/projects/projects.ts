import { LeadNeeded, NoProject, NotNow, type ProjectStatus, Refused } from "@repo/cloud-contract";
import { refuseProjectName } from "@repo/cloud-contract/project-name";
import type { Place } from "@repo/definition/hosting";
import type { BuildManifest } from "@repo/deploy/shared";
import type { RecordOf } from "pakshi";

import { noticesFor } from "../data/notices";
import { failWith } from "../data/refusals";
import { readLastRewind } from "../data/rewinds";
import { noted, noteIn } from "../deeds/note";
import { runtimeFor } from "../installation/runtimes";
import { handOut, listTeams, onlyWith, type Asked } from "../people/people";
import type { By } from "../people/save";
import { addressesOf, foundIn, limitTo, mainAddressOf, openPlatform } from "../platform";
import { site } from "../site";
import { isOffline } from "./record";
import { findKept, listNeededBuilds, listReleases } from "./releases";

export type Project = Pick<RecordOf<typeof site.system.data.projects>, "id" | "name" | "teamId">;

const isTaken = (name: string) =>
  new Refused({
    reason: `The name "${name}" is taken, or a deleted project had it. Choose another one.`,
  });

/** The caller has checked that this person leads the team. */
export async function addProject(
  { id: teamId, actor, right }: { readonly id: string } & By,
  name: string,
  visitors: Place | null,
) {
  const reason = refuseProjectName(name);
  if (reason !== null) throw new Refused({ reason });
  await limitTo(20, "new-project", teamId);
  // After a restore of this site, Cloudflare knows names that aren't in its records.
  if (foundIn(await openPlatform().isNameTaken(name)).isTaken) throw isTaken(name);
  return await site.system
    .batch((data) => {
      onlyWith(data, right);
      const id = data.projects.create({ teamId, name, visitors, staffCheckedAt: site.now() });
      noteIn(data, actor, { what: "site.made", project: { id, name, teamId } });
      return id;
    })
    .catch(failWith(() => isTaken(name), "duplicate"))
    .catch(failWith(() => new LeadNeeded(), "condition", "not_found"));
}

/** Those of all teams that somebody is in. An administrator sees every one. */
export async function listProjects(accountId: string) {
  const teams = await listTeams(accountId);
  return site.system.data.projects.all({
    where: { teamId: { in: teams.map(({ id }) => id) } },
    orderBy: { name: "asc" },
  });
}

/** So many earlier ones does the command show. */
const shownReleases = 10;

/** What `pakshi status` says. The page of a site has its releases elsewhere. */
export async function readStatus(project: Asked): Promise<ProjectStatus> {
  if (project.consent) {
    const status = await readState(project);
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
      preview: null,
      notices: [],
      earlier: [],
    };
  }
  const [status, { items }, isKept] = await Promise.all([
    readState(project),
    listReleases(project.id),
    findKept(project),
  ]);
  return {
    ...status,
    earlier: items
      .filter(({ isLive, build }) => !isLive && isKept(build))
      .slice(0, shownReleases)
      .map(({ number, at, by, deployKey }) => ({
        release: number,
        since: at,
        by: deployKey === null ? by : `deploy key ${deployKey}`,
      })),
  };
}

export async function readState({ id, name }: Pick<Project, "id" | "name">) {
  const [project, rewind, { items: releases }] = await Promise.all([
    site.system.data.projects.get(
      { id },
      { include: { refusedBuild: true, previewBuild: true, mainDomain: true } },
    ),
    readLastRewind(id),
    listReleases(id),
  ]);
  if (!project) throw new NoProject({ project: name });
  const { refusedBuild, previewBuild, previewAddress, previewUntil } = project;
  const live = releases.find(({ isLive }) => isLive);
  return {
    name,
    address: mainAddressOf(name, project.mainDomain),
    studio: addressesOf(name).studio,
    visitors: project.visitors,
    takenOffline: project.takenOffline ? { by: project.offlineBy, why: project.offlineWhy } : null,
    dataGoesAt: project.dataGoesAt,
    live: live
      ? { release: live.number, build: live.build, since: live.at, hasSource: live.hasSource }
      : null,
    working: project.run === null ? null : (project.step ?? "Waiting to start"),
    refused: refusedBuild?.problem
      ? { build: refusedBuild.hash, reason: refusedBuild.problem }
      : null,
    restoring: project.restoring !== null,
    rewind,
    notices: noticesFor({
      restoring: project.restoring,
      isWorking: project.run !== null,
      isOffline: isOffline(project),
      rewind,
    }),
    preview:
      previewBuild && previewAddress !== null && previewUntil
        ? {
            address: previewAddress,
            build: previewBuild.hash,
            until: previewUntil,
            buildId: previewBuild.id,
            isLive: previewBuild.id === project.liveBuildId,
          }
        : null,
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
      reason: `${name} is deleted, and its data goes soon. A lead can bring it back at ${site.url(`/sites/${name}`)}.`,
    });
  if (project.takenOffline)
    throw new Refused({
      reason: `${name} was taken offline, so nothing in it can be changed. A lead can put it online again at ${site.url(`/sites/${name}`)}.`,
    });
  return project;
}

export interface BuildTaken {
  readonly build: string;
  /** What it was built from, if that was saved. */
  readonly commit?: string | undefined;
}

export type BuildSelection = BuildTaken | { readonly buildId: string };

/** An offer establishes that the compiled files are present. Each source keeps its own record. */
export async function findBuild({ id: projectId, name }: Project, taken: BuildSelection) {
  if ("buildId" in taken) {
    const reviewed = await site.system.data.builds.get({ id: taken.buildId });
    if (reviewed?.projectId !== projectId)
      throw new Refused({ reason: `${name} has no such preview.` });
    return reviewed;
  }
  const { build: hash, commit } = taken;
  const build = await site.system.data.builds.get({ projectId, hash, source: "unavailable" });
  if (!build)
    throw new Refused({
      reason: `${name} has no build ${hash}. \`npx pakshi deploy\` uploads one.`,
    });
  if (commit === undefined) return build;
  return site.system.data.builds.upsert(
    { projectId, hash, source: commit },
    { format: build.format },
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
      { format: manifest.definition.format },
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

/** For whoever becomes an owner in the project's Studio. The link ends if whoever asked is removed. */
export async function linkForOwner(project: Asked, email: string) {
  await limitTo(20, "owner-link", project.id);
  const { actor } = project;
  const { url, expiresAt } = await noted(project, { what: "studio.owner_link", about: email }, () =>
    handOut(project, async () =>
      foundIn(await openPlatform().linkForOwner(project, { email, askedBy: actor.email })),
    ),
  );
  return { url, expiresAt: new Date(expiresAt) };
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
