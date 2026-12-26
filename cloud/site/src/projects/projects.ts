import { LeadNeeded, NoProject, NotNow, type ProjectStatus, Refused } from "@repo/cloud-contract";
import { refuseProjectName } from "@repo/cloud-contract/project-name";
import type { Place } from "@repo/definition/hosting";
import type { BuildManifest } from "@repo/deploy/shared";
import { type RecordOf, refused } from "pakshi";

import { noticesFor } from "../data/notices";
import { readLastRewind } from "../data/rewinds";
import { noted, noteIn } from "../deeds/note";
import { runtimeFor } from "../operator/runtimes";
import { handOut, listTeams, onlyWith, type Asked } from "../people/people";
import type { By } from "../people/save";
import { addressesOf, foundIn, limitTo, mainAddressOf, openPlatform } from "../platform";
import { site } from "../site";
import { isOffline } from "./record";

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
  try {
    return await site.system.batch((data) => {
      onlyWith(data, right);
      const id = data.projects.create({ teamId, name, visitors, staffCheckedAt: site.now() });
      noteIn(data, actor, { what: "site.made", project: { id, name, teamId } });
      return id;
    });
  } catch (error) {
    if (refused(error, "duplicate")) throw isTaken(name);
    if (refused(error, "condition", "not_found")) throw new LeadNeeded();
    throw error;
  }
}

/** Those of all teams that somebody is in. An administrator sees every one. */
export async function listProjects(accountId: string) {
  const teams = await listTeams(accountId);
  return site.system.data.projects.all({
    where: { teamId: { in: teams.map(({ id }) => id) } },
    orderBy: { name: "asc" },
  });
}

/** As many as Pakshi Cloud keeps for a rollback. */
const shownBuilds = 10;

export async function readStatus({ id, name }: Project): Promise<ProjectStatus> {
  const [project, rewind, { items }] = await Promise.all([
    site.system.data.projects.get(
      { id },
      {
        include: { liveBuild: true, refusedBuild: true, previewBuild: true, mainDomain: true },
      },
    ),
    readLastRewind(id),
    site.system.data.builds.list({
      where: { projectId: id, release: { not: null } },
      orderBy: { deployedAt: "desc" },
      limit: shownBuilds + 1,
    }),
  ]);
  if (!project) throw new NoProject({ project: name });
  const { liveBuild: live, refusedBuild, previewBuild, previewAddress, previewUntil } = project;
  const earlier = items.filter((build) => build.id !== live?.id).slice(0, shownBuilds);
  const people = new Map(
    await Promise.all(
      [...new Set(earlier.flatMap(({ deployedBy }) => deployedBy ?? []))].map(
        async (id) => [id, (await site.system.accounts.get({ id }))?.email ?? null] as const,
      ),
    ),
  );
  return {
    name,
    address: mainAddressOf(name, project.mainDomain),
    studio: addressesOf(name).studio,
    visitors: project.visitors,
    suspended: project.suspended,
    dataGoesAt: project.dataGoesAt,
    live:
      live?.release && live.liveAt
        ? {
            release: live.release,
            build: live.hash,
            since: live.liveAt,
            hasSource: live.commit !== null,
          }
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
        ? { address: previewAddress, build: previewBuild.hash, until: previewUntil }
        : null,
    missingKeys: (project.missingKeys ?? []).map(({ company, name }) => ({ company, name })),
    earlier: earlier.flatMap(({ release, liveAt, deployedBy, deployKey }) => {
      const by =
        deployKey === null ? (people.get(deployedBy ?? "") ?? null) : `deploy key ${deployKey}`;
      return release && liveAt ? [{ release, since: liveAt, by }] : [];
    }),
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
      reason: `${name} is deleted, and its data goes soon. A lead can bring it back at ${site.url(`/projects/${name}`)}.`,
    });
  if (project.suspended)
    throw new Refused({
      reason: `Pakshi Cloud has suspended ${name}, so nothing in it can be changed. Its data is still there. Write to us.`,
    });
  return project;
}

/** A build of which `offerBuild` missed nothing. */
export async function findBuild({ id: projectId, name }: Project, hash: string) {
  const build = await site.system.data.builds.get({ projectId, hash });
  if (!build)
    throw new Refused({
      reason: `${name} has no build ${hash}. \`npx pakshi deploy\` uploads one.`,
    });
  return build;
}

/**
 * Which files of a build the platform doesn't have yet. `manifest` is that of `packBuild`. Once
 * nothing is missing, the project has the build, and `deploy` takes it.
 */
export async function offerBuild(project: Project, manifest: BuildManifest) {
  // The platform makes room for new builds, and can't tell that one of an offline site has to stay.
  await openToChange(project);
  await limitTo(120, "offer", project.id);
  const { build, missing } = foundIn(await openPlatform().offerBuild(project, manifest));
  if (!missing.length)
    await site.system.data.builds.upsert(
      { projectId: project.id, hash: build },
      { format: manifest.definition.format },
    );
  return { build, missing };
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
  await site.system.data.projects.update(project.id, { needsOwner: false });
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
