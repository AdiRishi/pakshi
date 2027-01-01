import { minute } from "@repo/definition/time";
import { action, field, go, query } from "pakshi";

import { answerOf, readProject, orRefuse, refusals } from "../command/answers";
import { listDeeds } from "../deeds/list";
import { can, requireGrant, openProjectFor } from "../people/people";
import { addressesOf } from "../platform";
import { attemptOf, changeOf, stateOf } from "../projects/list";
import {
  activeReviews,
  endPreview,
  planPublication,
  previewEmails,
  previewLink,
} from "../projects/previews";
import { readState, siteStatus } from "../projects/projects";
import { compareLeft, findKept, findNewest, isLeft, listReleases } from "../projects/releases";
import { nominate } from "../projects/studio";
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
  run: ({ input, account }) =>
    readProject(account, input.name, "site.read", async (project) => {
      const canManage = project.role === "owner";
      const { refusedBuildId, refusedRuntime, skippedRuntime } = project;
      const [{ notices: _, refused, ...status }, offer, organization, reviews, domains, again] =
        await Promise.all([
          siteStatus(project),
          canManage ? findOffer(project) : null,
          site.system.data.organizations.get({ id: project.organizationId }),
          can(project, "previews.read") ? activeReviews(project) : [],
          can(project, "domains.read")
            ? site.system.data.domains.all({
                where: { projectId: project.id, state: { not: "ready" } },
                orderBy: { createdAt: "asc" },
              })
            : [],
          !can(project, "releases.read") || refusedBuildId === null
            ? null
            : findNewest(project.id, refusedBuildId),
        ]);
      const deleter =
        !can(project, "activity.read") || project.deletedBy === null
          ? null
          : await site.system.accounts.get({ id: project.deletedBy });
      const { live } = status;
      const published =
        can(project, "releases.read") && live
          ? await site.system.data.releases.get({ projectId: project.id, number: live.release })
          : null;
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
        stoppedDomain: can(project, "domains.read") ? project.stoppedDomain : null,
        /** Cloudflare gives some visitors the release before for a while. */
        isSpreading:
          status.live !== null &&
          status.live.release > 1 &&
          site.now().getTime() - status.live.since.getTime() < minute,
        /** The address that every site has, also with a domain of its own. */
        ownAddress: addressesOf(project.name).address,
        state: stateOf(project),
        attempt: attemptOf(project),
        change: changeOf(project),
        /** Nobody changes a site that was stopped on purpose. */
        canChange: !project.takenOffline && project.dataGoesAt === null,
        canManage,
        permissions: project.permissions.map(({ permission }) => permission),
        isAdministrator: !!(await site.system.data.administrators.get({ accountId: account.id })),
        organization: { id: project.organizationId, name: organization?.name ?? "" },
        needsOwner: project.needsOwner,
        offer: offer && { id: offer.id, organization: offer.to.name },
        deletedBy: deleter?.email ?? null,
        trouble: project.trouble,
        runtime: project.liveRuntime,
      };
    }),
});

export const readReleases = query({
  signedIn: true,
  input: { ...one, cursor: field.text({ optional: true }) },
  run: ({ input, account }) =>
    readProject(account, input.name, "releases.read", async (project) => {
      const [found, isKept] = await Promise.all([
        listReleases(project.id, input.cursor),
        findKept(project),
      ]);
      const { items, nextCursor } = found;
      return {
        items: items.map(
          ({ id, number, at, by, deployKey, backTo, changed, files, ...release }) => ({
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
            /** `null` if nobody can say now whether its files are still there. */
            canComeBack: release.isLive ? false : (isKept?.(release.build) ?? null),
          }),
        ),
        nextCursor,
        isCompared: !items.some(isLeft),
      };
    }),
});

/** Compares the files of those that nobody has compared yet. The page shows it with its next refresh. */
export const compareReleases = query({
  signedIn: true,
  input: { ...one, cursor: field.text({ optional: true }) },
  run: ({ input, account }) =>
    readProject(account, input.name, "releases.read", async (project) => {
      const { items } = await listReleases(project.id, input.cursor);
      await compareLeft(project, items);
    }),
});

/** Who did what with it. */
export const readSiteDeeds = query({
  signedIn: true,
  input: { ...one, cursor: field.text({ optional: true }) },
  run: ({ input, account }) =>
    readProject(account, input.name, "activity.read", async (project) => {
      return listDeeds({ project: project.id }, input.cursor);
    }),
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
      await rollBack(await openProjectFor(account, name, "releases.rollback"), release, {
        replaces,
      });
    }),
});

export const keepCurrent = action({
  signedIn: true,
  input: { ...one, build: field.text(), commit: field.text({ optional: true }) },
  refusals,
  run: ({ input: { name, build, commit }, account, refuse }) =>
    orRefuse(refuse, async () =>
      dropRefused(await openProjectFor(account, name, "releases.discard"), build, commit),
    ),
});

const selection = { ...one, id: field.text() };

export const openPreviewLink = action({
  signedIn: true,
  input: selection,
  refusals,
  run: ({ input: { name, id }, account, refuse }) =>
    orRefuse(refuse, async () =>
      previewLink(await openProjectFor(account, name, "previews.review"), id),
    ),
});

export const readPreviewEmails = action({
  signedIn: true,
  input: { ...selection, skip: field.number({ min: 0 }) },
  refusals,
  run: ({ input: { name, id, skip }, account, refuse }) =>
    orRefuse(refuse, async () =>
      previewEmails(await openProjectFor(account, name, "previews.inbox"), id, skip),
    ),
});

export const stopPreview = action({
  signedIn: true,
  input: selection,
  refusals,
  run: ({ input: { name, id }, account, refuse }) =>
    orRefuse(refuse, async () =>
      endPreview(await openProjectFor(account, name, "previews.end"), id),
    ),
});

/** What production still needs for a preview, and what it would leave behind. */
export const planPreview = query({
  signedIn: true,
  input: selection,
  run: ({ input: { name, id }, account }) =>
    readProject(account, name, "releases.publish", async (project) => {
      return answerOf(() => planPublication(project, id));
    }),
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
      const project = await openProjectFor(account, name, "releases.publish");
      if (secrets?.length) project.required.push(requireGrant(project, "secrets.set"));
      await deploy(project, { preview: id, replaces, secrets: secrets ?? [] });
    }),
});

export const openStudioSetup = query({
  signedIn: true,
  input: one,
  run: ({ account, input: { name } }) =>
    readProject(account, name, "studio.setup", async ({ id, ownership }) => ({
      name,
      projectId: id,
      ownership,
      studio: addressesOf(name).studio,
    })),
});

export const nominateStudioOwner = action({
  signedIn: true,
  input: {
    ...one,
    projectId: field.text(),
    ownership: field.number({ min: 0 }),
    email: field.text({ format: "email" }),
    replace: field.text({ optional: true }),
  },
  refusals,
  run: ({ account, input, refuse }) => orRefuse(refuse, () => nominate(account, input)),
});

/** Gives the site to another organization at once, or asks its owners. */
export const moveToOrganization = action({
  signedIn: true,
  input: { ...one, organization: field.text() },
  refusals,
  run: ({ input: { name, organization }, account, refuse }) =>
    orRefuse(refuse, async () =>
      transferProject(await openProjectFor(account, name, "transfer"), organization),
    ),
});

const reviewedOffer = { ...one, offerId: field.text() };

export const keepInOrganization = action({
  signedIn: true,
  input: reviewedOffer,
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () =>
      cancelOffer(await openProjectFor(account, input.name, "transfer"), input.offerId),
    ),
});

/** What an owner reads before their organization takes a site over, or `null` for everybody else. */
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
      live: live && { release: live.release, commit: live.commit },
      host: new URL(address).host,
    };
  },
});

export const takeSite = action({
  signedIn: true,
  input: reviewedOffer,
  refusals,
  run: async ({ input: { name, offerId }, account, refuse }) => {
    const id = await orRefuse(refuse, () => takeOver(account.id, name, offerId));
    return go(`/organizations/${id}`);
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
      takeOffline(await openProjectFor(account, name, "site.availability"), why ?? ""),
    ),
});

export const putSiteOnline = action({
  signedIn: true,
  input: one,
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () =>
      bringBack(await openProjectFor(account, input.name, "site.availability")),
    ),
});

export const startDeletion = action({
  signedIn: true,
  input: one,
  refusals,
  run: async ({ input: { name }, account, refuse }) => {
    await orRefuse(refuse, async () =>
      deleteProject(await openProjectFor(account, name, "site.delete")),
    );
    return go(`/sites/${name}`);
  },
});

export const undoDeletion = action({
  signedIn: true,
  input: one,
  refusals,
  run: ({ input, account, refuse }) =>
    orRefuse(refuse, async () =>
      cancelDeletion(await openProjectFor(account, input.name, "site.delete")),
    ),
});

/** Takes all records of the site back to a time of the last 30 days. */
export const rewindSite = action({
  signedIn: true,
  input: { ...one, to: field.datetime() },
  refusals,
  run: ({ input: { name, to }, account, refuse }) =>
    orRefuse(refuse, async () =>
      rewind(await openProjectFor(account, name, "data.rewind"), { id: crypto.randomUUID(), to }),
    ),
});
