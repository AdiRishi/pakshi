import { isAllowed } from "@repo/cloud-contract";
import { action, field, go, query } from "pakshi";

import { answerOf, orNotFound, orRefuse, refusals } from "../command/answers";
import { listDeeds } from "../deeds/list";
import { openProjectFor } from "../people/people";
import { addressesOf } from "../platform";
import { attemptOf, changeOf, stateOf } from "../projects/list";
import {
  activeReviews,
  endPreview,
  planPublication,
  previewEmails,
  previewLink,
} from "../projects/previews";
import { linkForOwner, readState } from "../projects/projects";
import { compareLeft, findKept, findNewest, isLeft, listReleases } from "../projects/releases";
import {
  cancelOffer,
  declineOffer,
  findOffer,
  findOfferFor,
  takeOver,
  transferProject,
} from "../projects/transfer";
import {
  bringBack,
  cancelDeletion,
  deleteProject,
  deploy,
  dropRefused,
  rewind,
  rollBack,
  takeOffline,
} from "../projects/wanted";
import { site } from "../site";
import { givenSecret, mostSecretsAtOnce } from "./settings";

const one = { name: field.text() };

export const openSite = query({
  signedIn: true,
  input: one,
  run: async ({ input, account }) => {
    const project = await orNotFound(openProjectFor(account, input.name, "developer"));
    const isLead = isAllowed(project.role, "lead");
    const { refusedBuildId, refusedRuntime, skippedRuntime } = project;
    const [{ notices: _, refused, ...status }, offer, organization, reviews, domains, again] =
      await Promise.all([
        readState(project),
        findOffer(project),
        site.system.data.organizations.get({ id: project.organizationId }),
        activeReviews(project),
        site.system.data.domains.all({
          where: { projectId: project.id, state: { not: "ready" } },
          orderBy: { createdAt: "asc" },
        }),
        refusedBuildId === null ? null : findNewest(project.id, refusedBuildId),
      ]);
    const deleter =
      project.deletedBy === null ? null : await site.system.accounts.get({ id: project.deletedBy });
    const { live } = status;
    const published =
      live &&
      (await site.system.data.releases.get({ projectId: project.id, number: live.release }));
    return {
      ...status,
      /** Who put the live release online. */
      published: published && { by: published.by, deployKey: published.deployKey },
      /** `release` is there if visitors had this build before, and somebody went back to it. */
      refused: refused && { ...refused, release: again?.number ?? null },
      /** A version of Pakshi that this site couldn't get. */
      upgrade:
        refusedRuntime !== null
          ? { version: refusedRuntime, why: project.refusedRuntimeWhy, isTried: true }
          : skippedRuntime !== null
            ? { version: skippedRuntime, why: project.skippedRuntimeWhy, isTried: false }
            : null,
      waitingDomains: domains.flatMap(({ hostname }) =>
        hostname === project.stoppedDomain ? [] : [hostname],
      ),
      previews: reviews.map(({ preview, isLive, createdAt }) => ({
        ...preview,
        createdAt,
        isLive,
        newerThanPreview:
          published && published.at > createdAt
            ? { release: published.number, by: published.by }
            : null,
      })),
      stoppedDomain: project.stoppedDomain,
      /** Cloudflare gives some visitors the release before for a while. */
      isSpreading:
        status.live !== null &&
        status.live.release > 1 &&
        site.now().getTime() - status.live.since.getTime() < 60_000,
      /** The address that every site has, also with a domain of its own. */
      ownAddress: addressesOf(project.name).address,
      state: stateOf(project),
      attempt: attemptOf(project),
      change: changeOf(project),
      /** Nobody changes a site that was stopped on purpose. */
      canChange: !project.takenOffline && project.dataGoesAt === null,
      isLead,
      isAdministrator: project.role === "administrator",
      organization: { id: project.organizationId, name: organization?.name ?? "" },
      needsOwner: project.needsOwner,
      offer: offer && { id: offer.id, organization: offer.to.name },
      deletedBy: deleter?.email ?? null,
      trouble: project.trouble,
      runtime: project.liveRuntime,
    };
  },
});

export const readReleases = query({
  signedIn: true,
  input: { ...one, cursor: field.text({ optional: true }) },
  run: async ({ input, account }) => {
    const project = await orNotFound(openProjectFor(account, input.name, "developer"));
    const [found, isKept] = await Promise.all([
      listReleases(project.id, input.cursor),
      findKept(project),
    ]);
    const { items, nextCursor } = found;
    return {
      items: items.map(({ id, number, at, by, deployKey, backTo, changed, files, ...release }) => ({
        id,
        number,
        build: release.build,
        commit: release.commit,
        at,
        by,
        deployKey,
        backTo,
        changed,
        files: (files ?? []).map(({ path, change }) => ({ path, change })),
        noStory: release.noStory,
        canComeBack: !release.isLive && isKept(release.build),
      })),
      nextCursor,
      isCompared: !items.some(isLeft),
    };
  },
});

/** Compares the files of those that nobody has compared yet. The page shows it with its next refresh. */
export const compareReleases = query({
  signedIn: true,
  input: { ...one, cursor: field.text({ optional: true }) },
  run: async ({ input, account }) => {
    const project = await orNotFound(openProjectFor(account, input.name, "developer"));
    const { items } = await listReleases(project.id, input.cursor);
    await compareLeft(project, items);
  },
});

/** Who did what with it. */
export const readSiteDeeds = query({
  signedIn: true,
  input: { ...one, cursor: field.text({ optional: true }) },
  run: async ({ input, account }) => {
    const project = await orNotFound(openProjectFor(account, input.name, "developer"));
    return listDeeds({ project: project.id }, input.cursor);
  },
});

export const goBack = action({
  signedIn: true,
  input: {
    ...one,
    release: field.number(),
    /** The release that was live when they decided, or `null` if there was none. */
    replaces: field.number({ optional: true, min: 1 }),
  },
  refusals,
  run: ({ input: { name, release, replaces }, account, refuse }) =>
    orRefuse(refuse, async () => {
      await rollBack(await openProjectFor(account, name, "developer"), release, { replaces });
    }),
});

export const keepCurrent = action({
  signedIn: true,
  input: { ...one, build: field.text() },
  refusals,
  run: ({ input: { name, build }, account, refuse }) =>
    orRefuse(refuse, async () =>
      dropRefused(await openProjectFor(account, name, "developer"), build),
    ),
});

const selection = { ...one, id: field.text() };

export const openPreviewLink = action({
  signedIn: true,
  input: selection,
  refusals,
  run: ({ input: { name, id }, account, refuse }) =>
    orRefuse(refuse, async () => previewLink(await openProjectFor(account, name, "developer"), id)),
});

export const readPreviewEmails = action({
  signedIn: true,
  input: { ...selection, skip: field.number({ min: 0 }) },
  refusals,
  run: ({ input: { name, id, skip }, account, refuse }) =>
    orRefuse(refuse, async () =>
      previewEmails(await openProjectFor(account, name, "developer"), id, skip),
    ),
});

export const stopPreview = action({
  signedIn: true,
  input: selection,
  refusals,
  run: ({ input: { name, id }, account, refuse }) =>
    orRefuse(refuse, async () => endPreview(await openProjectFor(account, name, "developer"), id)),
});

/** What production still needs for a preview, and what it would leave behind. */
export const planPreview = query({
  signedIn: true,
  input: selection,
  run: async ({ input: { name, id }, account }) => {
    const project = await orNotFound(openProjectFor(account, name, "developer"));
    return answerOf(() => planPublication(project, id));
  },
});

export const publishPreview = action({
  signedIn: true,
  input: {
    ...selection,
    replaces: field.number({ optional: true, min: 1 }),
    /** What this build still needs. They are saved only if it is published. */
    secrets: field.list({ optional: true, max: mostSecretsAtOnce, fields: givenSecret }),
  },
  refusals,
  run: ({ input: { name, id, replaces, secrets }, account, refuse }) =>
    orRefuse(refuse, async () => {
      const project = await openProjectFor(account, name, "developer");
      await deploy(project, { preview: id, replaces, secrets: secrets ?? [] });
    }),
});

/** A link with which somebody becomes an owner in Studio. Without an address, it is for this person. */
export const openOwnerLink = action({
  signedIn: true,
  input: { ...one, email: field.text({ format: "email", optional: true }) },
  refusals,
  run: ({ input: { name, email }, account, refuse }) =>
    orRefuse(refuse, async () =>
      linkForOwner(await openProjectFor(account, name, "lead"), email ?? account.email),
    ),
});

/** Gives the site to another organization at once, or asks its leads. */
export const moveToOrganization = action({
  signedIn: true,
  input: { ...one, organization: field.text() },
  refusals,
  run: ({ input: { name, organization }, account, refuse }) =>
    orRefuse(refuse, async () =>
      transferProject(await openProjectFor(account, name, "lead"), organization),
    ),
});

const reviewedOffer = { ...one, offerId: field.text() };

export const keepInOrganization = action({
  signedIn: true,
  input: reviewedOffer,
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () =>
      cancelOffer(await openProjectFor(account, input.name, "lead"), input.offerId),
    ),
});

/** What a lead reads before their organization takes a site over, or `null` for everybody else. */
export const openOffer = query({
  signedIn: true,
  input: one,
  run: async ({ input: { name }, account }) => {
    const found = await findOfferFor(account.id, name);
    if (!found) return null;
    const { offer, project } = found;
    const { live, address } = await readState(project);
    return {
      id: offer.id,
      by: offer.by.actor.email,
      at: offer.at,
      from: offer.from.name,
      organization: offer.to.name,
      isOnline: live !== null,
      host: new URL(address).host,
    };
  },
});

export const takeSite = action({
  signedIn: true,
  input: reviewedOffer,
  refusals,
  run: async ({ input: { name, offerId }, account, refuse }) => {
    await orRefuse(refuse, () => takeOver(account.id, name, offerId));
    return go(`/sites/${name}`);
  },
});

export const declineSite = action({
  signedIn: true,
  input: reviewedOffer,
  refusals,
  run: async ({ input: { name, offerId }, account, refuse }) => {
    await orRefuse(refuse, () => declineOffer(account.id, name, offerId));
    return go("/sites");
  },
});

export const takeSiteOffline = action({
  signedIn: true,
  input: { ...one, why: field.text({ optional: true, maxLength: 500 }) },
  refusals,
  run: ({ input: { name, why }, account, refuse }) =>
    orRefuse(refuse, async () =>
      takeOffline(await openProjectFor(account, name, "lead"), why ?? ""),
    ),
});

export const putSiteOnline = action({
  signedIn: true,
  input: one,
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => bringBack(await openProjectFor(account, input.name, "lead"))),
});

export const startDeletion = action({
  signedIn: true,
  input: one,
  refusals,
  run: async ({ input: { name }, account, refuse }) => {
    await orRefuse(refuse, async () => deleteProject(await openProjectFor(account, name, "lead")));
    return go(`/sites/${name}`);
  },
});

export const undoDeletion = action({
  signedIn: true,
  input: one,
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () => cancelDeletion(await openProjectFor(account, input.name, "lead"))),
});

/** Takes all records of the site back to a time of the last 30 days. */
export const rewindSite = action({
  signedIn: true,
  input: { ...one, to: field.datetime() },
  refusals,
  run: ({ input: { name, to }, account, refuse }) =>
    orRefuse(refuse, async () =>
      rewind(await openProjectFor(account, name, "lead"), { id: crypto.randomUUID(), to }),
    ),
});
