import { NotNow, NoProject, Refused } from "@repo/cloud-contract";
import { type BatchOf, type ChangesOf, type RecordOf, refused } from "pakshi";

import { refusedOnPage } from "../command/on-page";
import { failWith, ignore } from "../data/refusals";
import { findBookmark } from "../data/rewinds";
import type { DeedKind } from "../deeds/kinds";
import { asLongAsAllowed, endDeed, noteIn } from "../deeds/note";
import { bringAbout } from "../handlers/bring-about";
import { runtimeFor } from "../installation/runtimes";
import { lookAndWriteDown } from "../installation/write-down";
import { listOwners } from "../people/members";
import { type Asked, decisionOf, pendingCaller, saveForCaller } from "../people/people";
import { hasChanged, save } from "../people/save";
import { neverChecked } from "../people/studios";
import { foundIn, limitTo, openPlatform } from "../platform";
import { site } from "../site";
import { admitStart, inventoryChanged } from "./admission";
import { completeSecrets, type GivenSecret, limitSecrets } from "./complete-secrets";
import { privateLimits } from "./limits";
import { emailOffline, emailPaused } from "./offline-email";
import { retiringPreviews, reviewedBuild, week } from "./previews";
import { type BuildTaken, findBuild, openToChange, type Project } from "./projects";
import { atRest, isOffline } from "./record";
import {
  commitOf,
  findKept,
  findNewest,
  findRelease,
  listReleases,
  previousRelease,
} from "./releases";
import { requireSource } from "./source";
import { noOffer } from "./transfer";

/**
 * Starts a run that brings about what the record wants from now on. The run before it stops by
 * itself, because the record doesn't name it any more.
 */
export async function start(
  target: string | Asked,
  changes: ChangesOf<typeof site.system.data.projects> = {},
  {
    alsoSave,
    ...condition
  }: {
    readonly if?:
      | { readonly dataGoesAt: { readonly gt: Date } }
      | { readonly rewindId: null }
      | { readonly restoring: string; readonly wantedBuildId: string | null }
      | { readonly refusedBuildId: string; readonly reviewedRuntime: string | null }
      | {
          readonly organizationId: string;
          readonly ownership: number;
          readonly takenOffline: false;
          readonly dataGoesAt: null;
          readonly restoring?: null;
          readonly rewindId?: null;
          readonly run?: string | null;
          readonly liveBuildId?: string | null;
          readonly liveRuntime?: string | null;
          readonly newestRelease?: number;
        }
      | {
          readonly run: string | null;
          readonly wantedBy: string;
          readonly wantedDeed: string | null;
        }
      | typeof atRest;
    /** Saved in one step with the project. */
    readonly alsoSave?: (data: BatchOf<typeof site.system>) => void;
  } = {},
) {
  const run = crypto.randomUUID();
  const projectId = typeof target === "string" ? target : target.id;
  const write = (data: BatchOf<typeof site.system>) => {
    alsoSave?.(data);
    data.projects.update(
      projectId,
      { ...changes, run, step: null, progressAt: site.now() },
      condition,
    );
  };
  if (typeof target === "string") await site.system.batch(write);
  else await saveForCaller(target, write);
  try {
    await bringAbout.start({ projectId, run }, { id: run });
  } catch (error) {
    console.error(`Couldn't confirm the start of the run for project ${projectId}.`, error);
    // The workflow may have started and reported progress before its reply was lost.
    await site.system.data.projects
      .update(
        projectId,
        {
          step: "Pakshi couldn't confirm the start. It will try again after five minutes without progress",
        },
        { if: { run, step: null } },
      )
      .catch(ignore("condition"));
  }
}

/**
 * The activity entry saved alongside the requested change.
 */
export const by =
  (project: Asked, what: DeedKind, deed: { about?: string; state?: "began"; id?: string } = {}) =>
  (data: BatchOf<typeof site.system>) => {
    noteIn(data, project.actor, { what, project, ...deed });
  };
type Saving = NonNullable<Parameters<typeof start>[2]>;
/** The project is still as somebody saw it when they decided. */
type AsLooked = Extract<Saving["if"], { readonly ownership: number }>;

/** Who wants a build from now on, and the line that says so until visitors get it. */
function wantedFrom(project: Asked, what: DeedKind, about?: string) {
  const id = crypto.randomUUID();
  const deed = { state: "began", id, ...(about !== undefined && { about }) } as const;
  return {
    wantedBy: project.actor.accountId,
    decision: decisionOf(project),
    wantedDeed: id,
    alsoSave: by(project, what, deed),
  };
}
type WantedFrom = Pick<
  ChangesOf<typeof site.system.data.projects>,
  "wantedBy" | "wantedDeed" | "decision"
>;

/** Writes down what is wanted for a project from now on. */
const want = (
  target: Asked,
  wish:
    | {
        readonly takenOffline: true;
        readonly offlineBy: string | null;
        readonly offlineWhy: string | null;
        /** A first deployment that isn't online yet ends, so that nothing follows once it is allowed. */
        readonly wantedBuildId?: null;
        readonly wantedRuntime?: null;
      }
    | { readonly takenOffline: false; readonly offlineBy: null; readonly offlineWhy: null }
    | ({
        readonly wantedBuildId: string;
        readonly wantedRuntime: string;
        /** The ID of the backup whose data comes first. Without one, a restore isn't wanted any more. */
        readonly restoring: string | null;
        readonly restoredBackup: null;
        readonly staffCheckedAt?: Date;
        /** Another build can take a version that the one before couldn't. */
        readonly skippedRuntime: null;
        readonly skippedRuntimeWhy: null;
      } & WantedFrom),
  saving?: Saving,
) => start(target, { ...wish, trouble: null, refusedBuildId: null }, saving);

const wantRelease = (
  target: Asked,
  release: {
    readonly wantedBuildId: string;
    readonly wantedRuntime: string;
    readonly reviewedRuntime?: string | null;
    readonly restoring?: string;
    readonly staffCheckedAt?: Date;
  } & WantedFrom,
  saving?: Saving,
) =>
  want(
    target,
    {
      restoring: null,
      restoredBackup: null,
      reviewedRuntime: null,
      ...release,
      skippedRuntime: null,
      skippedRuntimeWhy: null,
    },
    saving,
  );

/**
 * A change that withdraws the previews is only saved if nobody wrote to the project since it was read,
 * and a look at its domain can do that in the same moment. So it reads everything once more. Whoever has
 * lost permission is refused again.
 */
async function onceMoreIfChanged<Saved>(work: () => Promise<Saved>) {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof NoProject)) throw error;
    return await work();
  }
}

/**
 * Visitors find no site from then on. The data, the files and Studio stay. Before the first release,
 * this only keeps everybody from deploying.
 */
export async function takeOffline(asked: Asked, why: string) {
  const { takenOffline } = (await site.system.data.projects.get({ id: asked.id })) ?? {};
  if (takenOffline)
    throw new Refused({ reason: `${asked.name} is offline already, and nobody can deploy it.` });
  await limitTo(10, "offline", asked.id);
  // Somebody has to be able to do this at any time, also with a record from a backup.
  try {
    await lookAndWriteDown(asked);
  } catch (error) {
    if (!(error instanceof NotNow) && !(error instanceof Refused)) throw error;
  }
  const { email } = asked.actor;
  const { wasLive, endedDeed } = await onceMoreIfChanged(async () => {
    const project = await site.system.data.projects.get({ id: asked.id });
    const wasLive = project?.liveBuildId != null;
    // A restore goes on later with the same build, and only once its data is there.
    const endsDeployment = !wasLive && project?.restoring == null;
    const previews = await retiringPreviews(asked, project?.version);
    await asLongAsAllowed(asked, () =>
      want(
        asked,
        {
          takenOffline: true,
          offlineBy: email,
          offlineWhy: why,
          ...(endsDeployment && { wantedBuildId: null, wantedRuntime: null }),
        },
        {
          alsoSave(data) {
            previews.save(data);
            by(asked, wasLive ? "site.offline" : "site.paused", { about: why })(data);
          },
        },
      ),
    );
    return { wasLive, endedDeed: endsDeployment ? (project?.wantedDeed ?? null) : null };
  });
  await endDeed(endedDeed, "failed");
  for (const to of await listOwners(asked.organizationId))
    if (to !== email)
      await (wasLive ? emailOffline : emailPaused)({ to, by: email, project: asked.name, why });
}

export async function bringBack(asked: Asked) {
  await limitTo(10, "offline", asked.id);
  const { liveBuildId = null } = (await site.system.data.projects.get({ id: asked.id })) ?? {};
  const what = liveBuildId === null ? "site.resumed" : "site.online";
  await asLongAsAllowed(asked, () =>
    want(
      asked,
      { takenOffline: false, offlineBy: null, offlineWhy: null },
      { alsoSave: by(asked, what) },
    ),
  );
}

/**
 * Makes Cloudflare as the record of a project says, also if the record is the older one. Data that
 * should be gone by now stays for another week.
 */
export async function followRecord(asked: Asked) {
  const { id, name } = asked;
  const { known } = foundIn(await openPlatform().findLive({ id, name }));
  const project = await site.system.data.projects.get({ id });
  const isOver = project?.dataGoesAt && project.dataGoesAt <= site.now();
  const isStaying = !project || isOffline(project);
  const deed = crypto.randomUUID();
  await start(
    asked,
    {
      newestRelease: known,
      trouble: null,
      ...(!isStaying && { wantedDeed: deed }),
      ...(isOver && { dataGoesAt: new Date(site.now().getTime() + week) }),
    },
    { alsoSave: by(asked, "records.applied", isStaying ? {} : { state: "began", id: deed }) },
  );
}

/** Takes the project offline now, and says when its data goes. */
export async function deleteProject(asked: Asked) {
  const { id, actor } = asked;
  const project = await site.system.data.projects.get({ id });
  if (project?.dataGoesAt) return project.dataGoesAt;
  await limitTo(10, "deletion", id);
  const dataGoesAt = new Date(site.now().getTime() + week);
  const gone = { dataGoesAt, deletedBy: actor.accountId, trouble: null };
  await onceMoreIfChanged(async () => {
    const previews = await retiringPreviews(asked);
    await asLongAsAllowed(asked, () =>
      start(
        asked,
        { ...gone, ...noOffer },
        {
          alsoSave(data) {
            previews.save(data);
            inventoryChanged(data);
            by(asked, "site.deleted")(data);
          },
        },
      ),
    );
  });
  return dataGoesAt;
}

export async function cancelDeletion(asked: Asked) {
  const { id, name } = asked;
  await limitTo(10, "deletion", id);
  try {
    await start(
      asked,
      { dataGoesAt: null, deletedBy: null, trouble: null },
      { if: { dataGoesAt: { gt: site.now() } }, alsoSave: by(asked, "site.kept") },
    );
  } catch (error) {
    if (refused(error, "not_found")) throw new NoProject({ project: name });
    if (!refused(error, "condition")) throw error;
    const { dataGoesAt } = (await site.system.data.projects.get({ id })) ?? {};
    // Somebody else has just brought it back.
    if (dataGoesAt === null) return;
    // Then it was the permission of whoever asks that has ended.
    if (dataGoesAt && dataGoesAt > site.now()) throw new NoProject({ project: name });
    throw new Refused({ reason: `The data of ${name} is gone, so it can't come back.` });
  }
}

/** For the projects whose week is over. */
export async function deleteForGood() {
  const over = { dataGoesAt: { lte: site.now() }, run: null };
  for await (const { id } of site.system.data.projects.all({ where: over })) await start(id);
}

type OpenProject = Awaited<ReturnType<typeof openToChange>>;

/** The version of the Runtime that production gets, which has to be the one of the review. */
async function productionRuntime(project: OpenProject, reviewed: string | null) {
  const wanted = await runtimeFor(project);
  if (reviewed !== null && reviewed !== wanted)
    throw new Refused({
      reason: `The preview used Runtime ${reviewed}, but production would use ${wanted}. Ask the administrator to align the preview and production versions, then run \`npx pakshi preview --prebuilt\` and review the new link before publishing.`,
    });
  return wanted;
}

/**
 * As in an owner's account, a deployment brings the newest Runtime along. One that goes on after it was
 * refused stays that of whoever began it.
 */
async function wantBuild(
  caller: Asked,
  project: OpenProject,
  buildId: string,
  {
    alsoSave,
    ...from
  }: WantedFrom & { readonly restoring?: string; readonly reviewedRuntime: string | null } & Pick<
      Saving,
      "alsoSave"
    >,
  onlyIf: NonNullable<Saving["if"]>,
) {
  const wantedRuntime = await productionRuntime(project, from.reviewedRuntime);
  await wantRelease(
    caller,
    {
      wantedBuildId: buildId,
      wantedRuntime,
      // Some of a backup can be there, and with it somebody who was removed since.
      ...(project.restoring !== null && { staffCheckedAt: neverChecked }),
      ...from,
    },
    { ...(alsoSave && { alsoSave }), if: onlyIf },
  );
  if (from.wantedDeed) await endDeed(project.wantedDeed, "failed");
}

export async function resumeDeployment(project: OpenProject, refusedBuildId: string) {
  const { reviewedRuntime, wantedBy, decision } = project;
  const caller = decision && wantedBy ? await pendingCaller(project, wantedBy, decision) : null;
  if (!caller) {
    await stopDeployment(project);
    return;
  }
  const condition = { refusedBuildId, reviewedRuntime };
  try {
    await wantBuild(caller, project, refusedBuildId, { reviewedRuntime }, condition);
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    await site.system.batch((data) => {
      data.projects.update(project.id, { reviewedRuntime }, { if: condition });
      data.builds.update(refusedBuildId, { problem: error.reason });
    });
  }
}

/** Visitors keep what they have, and a build that was refused doesn't go on once its secrets are there. */
export async function dropRefused(asked: Asked, build: string, commit: string | null) {
  const { id, refusedBuildId, refusedBuild } = await openToChange(asked);
  if (refusedBuild?.hash !== build || commitOf(refusedBuild) !== commit) throw hasChanged();
  await save(asked, (data) => {
    data.projects.update(
      id,
      { refusedBuildId: null, reviewedRuntime: null },
      { if: { run: null, refusedBuildId } },
    );
    noteIn(data, asked.actor, { what: "site.dropped", project: asked });
  });
}

interface PreviewApproval {
  readonly preview: string;
  readonly replaces: number | null;
  /** What production still misses for this build. */
  readonly secrets?: readonly GivenSecret[];
}

const isRecovering = ({ name }: Project) =>
  new Refused({ reason: `Wait for recovery of ${name} to finish before deploying.` });

/** Somebody decided about the release that was live then, so nothing may have come between. */
async function checkApproval({ id, name, run, liveBuildId }: OpenProject, replaces: number | null) {
  if (run !== null)
    throw new Refused({
      reason: `A change to ${name} is in progress. Wait for it to finish, then look again before you decide.`,
    });
  if (liveBuildId === null && replaces === null) return;
  const current = liveBuildId === null ? null : await findNewest(id, liveBuildId);
  if (current?.number !== replaces)
    throw new Refused({
      reason: current
        ? `Release ${current.number} is live now. Look at it before you replace it.`
        : `${name} has no live release any more. Look again before you decide.`,
    });
}

/** The same, for the moment in which the decision is saved. */
const asReviewed = (asked: Asked, project: OpenProject): AsLooked => ({
  organizationId: asked.organizationId,
  ownership: asked.ownership,
  takenOffline: false,
  dataGoesAt: null,
  restoring: null,
  rewindId: null,
  run: null,
  liveBuildId: project.liveBuildId,
  liveRuntime: project.liveRuntime,
  newestRelease: project.newestRelease,
});

const orChanged = <Saved>({ name }: Project, work: () => Promise<Saved>) =>
  work().catch(
    failWith(
      `${name} changed. Load the page again, and look before you decide.`,
      "condition",
      "not_found",
    ),
  );

/** Save the exact source and the production decision together, while the review is still open. */
async function requestRelease(asked: Asked, taken: BuildTaken | PreviewApproval, backup?: string) {
  const project = await openToChange(asked);
  const reviewing = "preview" in taken;
  const scoped = asked.credential && "login" in asked.credential && asked.credential.scoped;
  if ((reviewing || scoped) && (project.restoring || project.rewindId)) throw isRecovering(project);
  if (reviewing) await checkApproval(project, taken.replaces);
  if (!backup) await asLongAsAllowed(asked, () => admitStart(asked, "deploy"));
  const { build, runtime: reviewedRuntime } = reviewing
    ? await reviewedBuild(asked, taken.preview)
    : { build: await findBuild(project, taken), runtime: null };
  await requireSource(project, build);
  const { alsoSave, ...from } = wantedFrom(asked, backup ? "data.restored" : "site.deployed");
  const { accountId, deployKey } = asked.actor;
  const allowed: AsLooked = reviewing
    ? asReviewed(asked, project)
    : {
        organizationId: asked.organizationId,
        ownership: asked.ownership,
        takenOffline: false,
        dataGoesAt: null,
        ...(scoped && { restoring: null, rewindId: null }),
      };
  /** Refuses the batch if the preview has ended since. */
  const withReview = (data: BatchOf<typeof site.system>) => {
    if (reviewing)
      data.previews.update(
        taken.preview,
        { buildId: build.id },
        { if: { projectId: project.id, buildId: build.id, until: { gt: site.now() } } },
      );
  };
  const submit = (onlyIf: AsLooked) =>
    wantBuild(
      asked,
      project,
      build.id,
      {
        ...from,
        reviewedRuntime,
        ...(backup && { restoring: backup }),
        alsoSave(data) {
          alsoSave(data);
          withReview(data);
          data.builds.update(build.id, {
            problem: null,
            ...(build.id !== project.liveBuildId && {
              deployedBy: accountId,
              deployKey,
              deployedAt: site.now(),
            }),
          });
        },
      },
      onlyIf,
    );
  if (!reviewing) return asLongAsAllowed(asked, () => submit(allowed));
  const { secrets = [] } = taken;
  if (!secrets.length) return orChanged(project, () => submit(allowed));
  await productionRuntime(project, reviewedRuntime);
  await limitSecrets(project);
  // The values are kept outside of this database. So this approval first takes the project, and no other
  // approval can save its values or begin a release until it is done.
  const claim = crypto.randomUUID();
  await orChanged(project, () =>
    saveForCaller(asked, (data) => {
      withReview(data);
      data.projects.update(
        project.id,
        { run: claim, step: "Saving the secrets of the build", progressAt: site.now() },
        { if: allowed },
      );
    }),
  );
  let isSaved = false;
  try {
    await completeSecrets(asked, build.hash, secrets);
    isSaved = true;
    await orChanged(project, () => submit({ ...allowed, run: claim }));
  } catch (error) {
    await site.system.data.projects
      .update(project.id, { run: null, step: null }, { if: { run: claim } })
      .catch(ignore("condition"));
    if (isSaved && error instanceof Refused)
      throw new Refused({ reason: `${error.reason} The secrets are saved.` });
    throw error;
  }
}

export const deploy = (asked: Asked, taken: BuildTaken | PreviewApproval) =>
  requestRelease(asked, taken);

/**
 * Wants what visitors get again, wherever something that these people began isn't online: it still runs,
 * it was refused and waits for a secret, or the project is offline. Otherwise a colleague could put it
 * online later without knowing. A run stops at its next step, because the record names another one.
 * `false` if something changed meanwhile, and somebody has to look again.
 */
export async function stopDeploymentsOf(accounts: readonly string[]) {
  let isDone = true;
  const theirs = site.system.data.projects.all({ where: { wantedBy: { in: accounts } } });
  for await (const project of theirs) isDone = (await stopDeployment(project)) && isDone;
  return isDone;
}

export async function stopDeployment(project: RecordOf<typeof site.system.data.projects>) {
  const { id, run, wantedBy, wantedBuildId, wantedDeed, refusedBuildId } = project;
  const { liveBuildId, liveRuntime, restoring } = project;
  const isOnline = wantedBuildId === liveBuildId;
  // A restore only goes on with the command of whoever began it.
  if (wantedBy === null || restoring !== null || (isOnline && refusedBuildId === null)) return true;
  const nothing = {
    refusedBuildId: null,
    wantedBy: null,
    wantedDeed: null,
    decision: null,
    reviewedRuntime: null,
  };
  const asBefore = { if: { run, wantedBy, wantedDeed } };
  try {
    if (isOnline) await site.system.data.projects.update(id, nothing, asBefore);
    else
      await start(
        id,
        { wantedBuildId: liveBuildId, wantedRuntime: liveRuntime, ...nothing },
        asBefore,
      );
    await endDeed(wantedDeed, "failed");
  } catch (error) {
    if (!refused(error, "condition")) throw error;
    return false;
  }
  return true;
}

/** Makes the project ready for a backup, whose site this build is. */
export const restore = (asked: Asked, taken: BuildTaken, backup: string) =>
  requestRelease(asked, taken, backup);

/**
 * Puts an earlier release online again, or for `null` the one before the live one. Whoever has `reviewed`
 * what is live only replaces that. The command names no such release, and replaces whatever is wanted.
 */
export async function rollBack(
  project: Asked,
  release: number | null,
  reviewed?: { readonly replaces: number | null },
) {
  const opened = await openToChange(project);
  if (reviewed) {
    if (opened.restoring || opened.rewindId) throw isRecovering(opened);
    await checkApproval(opened, reviewed.replaces);
  }
  const live = opened.liveBuildId ? await findNewest(project.id, opened.liveBuildId) : null;
  const last = live ?? (await findNewest(project.id));
  if (!last)
    throw new Refused({
      reason: `${project.name} isn't online yet, so there is nothing to go back to.`,
    });
  await limitTo(privateLimits.deployMinute, "rollback", project.id, "minute");
  await limitTo(privateLimits.deployHour, "rollback", project.id);
  const isKept = await findKept(project);
  if (!isKept)
    throw new Refused({
      reason: `Pakshi couldn't check which releases of ${project.name} can come back. Try again in a minute.`,
    });
  // After a rollback, skip the release that prompted it.
  const newest = live ? (live.backTo ?? live.number) : last.number + 1;
  const target =
    release === null
      ? await previousRelease(project.id, newest, live?.build?.hash, isKept)
      : await findRelease(project.id, release);
  if (!target?.build || target.buildId === opened.liveBuildId || !isKept(target.build.hash)) {
    const { items } = await listReleases(project.id, null, 100);
    const others = items.flatMap((one) => (!one.isLive && isKept(one.build) ? [one.number] : []));
    const what = target
      ? `${project.name} can't go back to release ${target.number}.`
      : `${project.name} has no release ${release ?? "before the live one"}.`;
    throw refusedOnPage({
      reason: `${what} ${others.length ? `\`npx pakshi rollback <release>\` can bring back ${others.join(", ")}.` : "There is no other one."}`,
      onPage: `${what} ${others.length ? `Release ${others.join(", ")} can come back.` : "There is no other one."}`,
    });
  }
  const { alsoSave, ...from } = wantedFrom(project, "site.went_back", String(target.number));
  const wanted = {
    wantedBuildId: target.buildId,
    wantedRuntime: opened.liveRuntime ?? (await runtimeFor(opened)),
    ...from,
  };
  if (reviewed)
    await orChanged(project, () =>
      wantRelease(project, wanted, { alsoSave, if: asReviewed(project, opened) }),
    );
  else await asLongAsAllowed(project, () => wantRelease(project, wanted, { alsoSave }));
  await endDeed(opened.wantedDeed, "failed");
  return {
    build: target.build.hash,
    release: target.number,
    from: last.number,
    hasSource: commitOf(target.build) !== null,
    commit: commitOf(target.build),
  };
}

/**
 * Takes the records of a project back to an earlier time, or to those from before a rewind. The
 * command gives the ID, so that the same call can come twice.
 */
export async function rewind(asked: Asked, { id, to }: { readonly id: string; readonly to: Date }) {
  const project = await openToChange(asked);
  if ((await site.system.data.rewinds.get({ id }))?.projectId === asked.id) return;
  if (project.liveBuildId === null)
    throw new Refused({ reason: `${asked.name} isn't online yet, so it has no earlier records.` });
  if (project.rewindId !== null) throw isTakenBack(asked);
  if (to >= site.now()) throw new Refused({ reason: "This time isn't in the past." });
  await limitTo(2, "rewind", asked.id, "minute");
  await limitTo(10, "rewind", asked.id);
  const values = {
    projectId: asked.id,
    to,
    bookmark: await findBookmark(asked, to),
    askedBy: asked.actor.accountId,
    decision: decisionOf(asked),
    askedAt: site.now(),
  };
  try {
    await start(
      asked,
      { rewindId: id, trouble: null },
      {
        if: { rewindId: null },
        alsoSave(data) {
          // `takeBack` finds the line by the ID of the rewind.
          by(asked, "data.rewound", { about: to.toISOString(), state: "began", id })(data);
          data.rewinds.create(values, { id });
        },
      },
    );
  } catch (error) {
    // The same call has come a second time in this moment.
    if (refused(error, "duplicate")) return;
    if (refused(error, "not_found")) throw new NoProject({ project: asked.name });
    throw refused(error, "condition") ? isTakenBack(asked) : error;
  }
}

const isTakenBack = ({ name }: Project) =>
  new Refused({ reason: `Somebody else takes the records of ${name} back now.` });
