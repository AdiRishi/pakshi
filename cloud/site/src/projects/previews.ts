import { NoProject, Refused } from "@repo/cloud-contract";
import { mostPreviews } from "@repo/cloud-projects/rules";
import { day, minute } from "@repo/definition/time";
import * as Arr from "effect/Array";
import { type BatchOf, type ChangesOf, refused } from "pakshi";

import { failWith, ignore } from "../data/refusals";
import { asLongAsAllowed, noted } from "../deeds/note";
import { handOut, saveForCaller, type Asked } from "../people/people";
import { foundIn, limitTo, openPlatform } from "../platform";
import { changesPerBatch, site } from "../site";
import { admitStart, checkPreview, inventoryChanged } from "./admission";
import { tryRegisterOwner } from "./ownership";
import { type BuildTaken, findBuild, openToChange, type Project } from "./projects";
import { isOffline } from "./record";

export const week = 7 * day;

const ended = () =>
  new Refused({ reason: "This preview has ended. Make another one to review it." });

function authorize(data: BatchOf<typeof site.system>, asked: Asked) {
  const { organizationId } = asked;
  data.projects.update(
    asked.id,
    { organizationId },
    { if: { takenOffline: false, dataGoesAt: null } },
  );
}

export const putPreview = (asked: Asked, taken: BuildTaken) =>
  noted(asked, { what: "preview.made" }, () => makePreview(asked, taken));

async function makePreview(asked: Asked, taken: BuildTaken) {
  await checkPreview(await openToChange(asked));
  const { id: buildId, hash: build } = await findBuild(asked, taken);
  const engine = openPlatform();
  const runtime = await engine.previewRuntime();
  await tryRegisterOwner(asked, "register");
  const until = new Date(site.now().getTime() + week);
  const projectId = asked.id;
  let refusal: Refused | NoProject | undefined;
  let claimed: string | undefined;
  try {
    const result = foundIn(
      await engine.putPreview(
        asked,
        { build, runtime, until },
        {
          async claim(id) {
            await asLongAsAllowed(asked, () =>
              admitStart(asked, (data) => {
                data.previews.create(
                  {
                    projectId,
                    buildId,
                    runtime,
                    until: new Date(site.now().getTime() + 10 * minute),
                  },
                  { id },
                );
              }),
            )
              .catch(
                failWith(`A site can have up to ${mostPreviews} previews. End one first.`, "full"),
              )
              .catch((error) => {
                // A Worker callback loses the refusal class on its round trip through Engine.
                if (error instanceof Refused || error instanceof NoProject) refusal = error;
                throw error;
              });
            claimed = id;
          },
          async note({ id, address, studio, release }) {
            if (id !== claimed) throw ended();
            await saveForCaller(asked, (data) => {
              authorize(data, asked);
              data.previews.update(
                id,
                { until, ready: { address, studio, release } },
                { if: { projectId, buildId, until: { gt: site.now() } } },
              );
            }).catch(failWith(ended, "condition", "not_found"));
          },
        },
      ),
    );
    await reviewedBuild(asked, result.id);
    return result;
  } catch (error) {
    if (claimed) await withdraw(asked, claimed);
    throw refusal ?? error;
  }
}

export async function activeReviews({ id: projectId, ownership }: Pick<Asked, "id" | "ownership">) {
  const rows = await site.system.data.previews.all({
    where: { projectId, until: { gt: site.now() } },
    include: { project: true, build: true },
    orderBy: { until: "desc" },
  });
  return rows.flatMap(({ project, id, build, ready, runtime, until, createdAt }) =>
    project && project.ownership === ownership && !isOffline(project) && ready && build
      ? [
          {
            preview: { id, ...ready, runtime, until, build: build.hash },
            isLive: build.id === project.liveBuildId && runtime === project.liveRuntime,
            createdAt,
          },
        ]
      : [],
  );
}

export async function listPreviews(asked: Asked) {
  return (await activeReviews(asked)).map(({ preview }) => preview);
}

export async function reviewedBuild(asked: Asked, id: string) {
  const row = await site.system.data.previews.get(
    { id },
    { include: { project: true, build: true } },
  );
  if (!row?.ready || !row.build || row.projectId !== asked.id || row.until <= site.now())
    throw ended();
  if (row.project?.ownership !== asked.ownership || isOffline(row.project))
    throw new NoProject({ project: asked.name });
  return { build: row.build, runtime: row.runtime, project: row.project };
}

/** What production still needs for this build, and what the build would leave behind there. */
export async function planPublication(project: Asked, id: string) {
  const review = await reviewedBuild(project, id);
  await limitTo(20, "plan of a preview", project.id, "minute");
  const [{ missing }, left] = await Promise.all([
    openPlatform().listSecrets(project, review.build.hash).then(foundIn),
    findLeftBehind(project, review),
  ]);
  return { ...left, missing };
}

async function findLeftBehind(project: Asked, review: Awaited<ReturnType<typeof reviewedBuild>>) {
  if (review.project.liveBuildId === null)
    return { values: [], remarks: [], keptUntil: site.now(), isKnown: true };
  const { leftBehind } = foundIn(await openPlatform().findLeftBehind(project, review.build.hash));
  if (!leftBehind) return { values: [], remarks: [], keptUntil: site.now(), isKnown: false };
  return {
    isKnown: true,
    values: leftBehind.values,
    remarks: leftBehind.remarks,
    keptUntil: new Date(leftBehind.keptUntil),
  };
}

async function forReviewer<A>(asked: Asked, id: string, work: () => Promise<A>) {
  await reviewedBuild(asked, id);
  return handOut(asked, async () => {
    const result = await work();
    await reviewedBuild(asked, id);
    return result;
  });
}

export async function previewLink(asked: Asked, id: string) {
  await limitTo(20, "preview-link", asked.id);
  return forReviewer(asked, id, async () => {
    const { url, expiresAt } = foundIn(
      await openPlatform().previewLink(asked, id, asked.actor.email),
    );
    return { url, expiresAt: new Date(expiresAt) };
  });
}

export async function previewEmails(asked: Asked, id: string, skip: number) {
  await limitTo(60, "preview-emails", asked.id, "minute");
  return forReviewer(asked, id, async () =>
    foundIn(await openPlatform().previewEmails(asked, id, skip)),
  );
}

export const endPreview = (asked: Asked, id: string) =>
  asLongAsAllowed(asked, async () => {
    try {
      await saveForCaller(asked, (data) => {
        authorize(data, asked);
        data.previews.update(id, { until: site.now() }, { if: { projectId: asked.id } });
      });
    } catch (error) {
      if (!refused(error, "not_found")) throw error;
      // A retry can find the review gone. The same error can mean the caller lost access.
      await saveForCaller(asked, (data) => authorize(data, asked));
      return { pending: false };
    }
    return tryClear(asked, id);
  });

type HostProject = Pick<Project, "id" | "name">;

async function tryClear(project: HostProject, id: string) {
  try {
    const outcome = await openPlatform().endPreview(project, id);
    if (outcome.status === "later") return { pending: true };
    foundIn(outcome);
    await site.system
      .batch((data) => {
        data.previews.delete(id, { forever: true });
        inventoryChanged(data);
      })
      .catch(ignore("not_found"));
    return { pending: false };
  } catch (error) {
    console.error(`Couldn't end preview ${id} of ${project.name}. Cleanup will retry.`, error);
    return { pending: true };
  }
}

const markDue = (id: string) =>
  site.system.data.previews.update(id, { until: site.now() }).catch(ignore("not_found"));

export async function withdraw(project: HostProject, id: string) {
  await markDue(id);
  await tryClear(project, id);
}

/** An interrupted claim and a withdrawn review both stay due until the host confirms removal. */
export async function endOldPreviews() {
  const due = site.system.data.previews.all({
    where: { until: { lte: site.now() } },
    include: { project: true },
  });
  for await (const { id, project } of due) if (project) await tryClear(project, id);
}

/** A claim also writes the project, so the version check covers the whole set of reviews. */
export async function retiringPreviews(
  {
    id,
    name,
    organizationId,
    ownership,
  }: Pick<Asked, "id" | "name" | "organizationId" | "ownership">,
  expectedVersion?: string,
) {
  const version = expectedVersion ?? (await site.system.data.projects.get({ id }))?.version;
  if (version === undefined) throw new NoProject({ project: name });
  const rows = await site.system.data.previews.all({ where: { projectId: id } });
  return {
    save(
      data: BatchOf<typeof site.system>,
      changes: ChangesOf<typeof site.system.data.projects> = { organizationId },
    ) {
      data.projects.update(id, changes, { if: { version, organizationId, ownership } });
      for (const row of rows) data.previews.update(row.id, { until: site.now() });
    },
    async clear() {
      for (const row of rows) await tryClear({ id, name }, row.id);
    },
  };
}

async function madeBeforeRemoval(organizations: readonly string[] | null, at: Date) {
  const rows = site.system.data.previews.all({
    where: { createdAt: { lte: at } },
    include: { project: true },
  });
  const made = [];
  for await (const { id, project } of rows)
    if (project && (!organizations || organizations.includes(project.organizationId)))
      made.push({ id, project });
  return made;
}

export async function closePreviews(organizations: readonly string[] | null, at = site.now()) {
  const reviews = await madeBeforeRemoval(organizations, at);
  const until = site.now();
  // Make every withdrawal recoverable before waiting for the host.
  for (const batch of Arr.chunksOf(reviews, changesPerBatch)) {
    try {
      await site.system.batch((data) => {
        for (const { id } of batch) data.previews.update(id, { until });
      });
    } catch (error) {
      if (!refused(error, "not_found")) throw error;
      // A concurrent cleanup removed a row and the entire batch rolled back.
      for (const { id } of batch) await markDue(id);
    }
  }
  for (const { id, project } of reviews) await tryClear(project, id);
}

export async function listOpenPreviews(organizations: readonly string[] | null, at: Date) {
  const rows = await madeBeforeRemoval(organizations, at);
  return [...new Set(rows.map(({ project }) => project.name))].sort();
}
