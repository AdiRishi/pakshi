import { projectAccess, ProjectDomain, sitePermissions } from "@repo/cloud-contract";
import { installationSettings } from "@repo/cloud-contract/installation-settings";
import { mostEmailsADay } from "@repo/cloud-contract/limits";
import { organizationRoles } from "@repo/cloud-contract/organization-roles";
import { mostPreviews } from "@repo/cloud-projects/rules";
import { placeNames } from "@repo/definition/hosting";
import { defineSite, field, records } from "pakshi";

import { beforeRequest } from "./before-request";
import { deedStates, deeds } from "./deeds/kinds";
import { projectRecords, projectWindows } from "./projects/limits";

/** The Runtime accepts at most 100 changes in a batch. */
export const changesPerBatch = 100;
export const longestName = 60;
export const consoleTitle = `Pakshi at ${installationSettings.name}`;

const permissions = field.list({
  fields: { grantId: field.text() },
});

const decision = {
  grantId: field.text(),
  loginId: field.text({ optional: true }),
  keyId: field.text({ optional: true }),
};

const grant = field.group({
  optional: true,
  fields: {
    project: field.text(),
    projectId: field.text(),
    organizationId: field.text(),
    ownership: field.number(),
    permissions,
    access: field.select({ options: projectAccess }),
  },
});

export const site = defineSite({
  beforeRequest,
  turnstile: true,
  name: consoleTitle,
  timeZone: "UTC",
  languages: ["en", "fr"],
  email: { from: `${consoleTitle} <${installationSettings.email}>` },
  accounts: {
    join: installationSettings.join,
    signInWith: installationSettings.signInWith,
    fields: {
      hasArrived: field.boolean({ visitor: "hidden" }),
    },
  },
  pages: {
    look: installationSettings.look,
    signIn: "/sign-in",
    afterSignIn: "/sites",
    account: "/account",
  },
  secrets: [
    // The address of the first administrator. Another one makes that person an administrator too.
    "ADMINISTRATOR",
    // The domain of this installation.
    "SITES_DOMAIN",
  ],
  events: { "administrator.appointed": { noticeId: field.text() } },
  data: {
    ...projectRecords,
    organizations: records({
      staff: "hidden",
      fields: { name: field.text({ maxLength: longestName }) },
      unique: ["name"],
    }),
    memberships: records({
      staff: "hidden",
      owned: true,
      whenAccountDeleted: "refuse",
      fields: {
        organizationId: field.reference({ to: "organizations", whenDeleted: "delete" }),
        role: field.select({ options: organizationRoles }),
        // Promoting a former owner must not revive invitations from their earlier term.
        ownerTerm: field.number({ default: 0 }),
      },
      unique: [["accountId", "organizationId"]],
      indexes: ["organizationId"],
    }),
    siteGrants: records({
      staff: "hidden",
      fields: {
        membershipId: field.reference({ to: "memberships", whenDeleted: "delete" }),
        projectId: field.reference({ to: "projects", whenDeleted: "delete" }),
        ownership: field.number(),
        permission: field.select({ options: sitePermissions }),
      },
      unique: [["projectId", "ownership", "membershipId", "permission"]],
      indexes: ["membershipId"],
    }),
    admissions: records({
      staff: "hidden",
      owned: true,
      whenAccountDeleted: "delete",
      fields: { by: field.text({ optional: true }), at: field.datetime() },
      unique: ["accountId"],
    }),
    invitations: records({
      staff: "hidden",
      owned: true,
      whenAccountDeleted: "delete",
      fields: {
        organizationId: field.reference({ to: "organizations", whenDeleted: "delete" }),
        email: field.text({ format: "email" }),
        role: field.select({ options: organizationRoles }),
        by: field.text(),
        ownerId: field.reference({ to: "memberships", optional: true, whenDeleted: "delete" }),
        ownerTerm: field.number({ optional: true }),
        administratorId: field.reference({
          to: "administrators",
          optional: true,
          whenDeleted: "delete",
        }),
        expiresAt: field.datetime(),
      },
      unique: [
        ["accountId", "organizationId"],
        ["organizationId", "email"],
      ],
    }),
    membershipRevisions: records({
      staff: "hidden",
      owned: true,
      whenAccountDeleted: "delete",
      fields: {
        revision: field.text(),
        removalId: field.reference({ to: "removals", optional: true, whenDeleted: "delete" }),
      },
      unique: ["accountId"],
    }),
    /** They look after the installation, and may do in each organization what its owners do. */
    administrators: records({
      staff: "hidden",
      owned: true,
      // Only another one can take this away, so there always is one.
      whenAccountDeleted: "refuse",
      fields: { since: field.datetime() },
      unique: ["accountId"],
    }),
    /**
     * Those who were removed. Their accounts are blocked, and they have to go from the staff of each
     * project, also of one whose records somebody takes back to an earlier time.
     */
    removals: records({
      staff: "hidden",
      fields: {
        // Not a reference, because `site.system.accounts` doesn't know somebody who is blocked.
        person: field.text(),
        name: field.text({ optional: true }),
        /** All that they had, and first the one that they had last. */
        addresses: field.list({ fields: { email: field.text() } }),
        /** Theirs, and those that they had before and have deleted. */
        accounts: field.list({ fields: { account: field.text() } }),
        /** The organizations that they were in. */
        organizations: field.list({ optional: true, fields: { organization: field.text() } }),
        /** An administrator, who could see the previews of all organizations. */
        isEverywhere: field.boolean(),
        /** Who removed them. */
        by: field.text(),
        at: field.datetime(),
        // What is still to do has no time here. `people/removal.ts` goes on with it.
        /** Their account was closed. */
        blockedAt: field.datetime({ optional: true }),
        /** What they had begun was stopped. */
        stoppedAt: field.datetime({ optional: true }),
      },
      unique: ["person"],
      indexes: ["at"],
    }),
    /** Who did what. A line that says that something began changes once it is known how it ended. */
    deeds: records({
      staff: "hidden",
      fields: {
        what: field.select({ options: deeds }),
        // No references, so that a line stays when a person, a project or an organization goes.
        person: field.text({ optional: true }),
        /** Address of who did it. */
        by: field.text(),
        deployKey: field.text({ optional: true }),
        project: field.text({ optional: true }),
        projectName: field.text({ optional: true }),
        /** Organization that had the project then, or that somebody came into or left. */
        organization: field.text({ optional: true }),
        organizationName: field.text({ optional: true }),
        destination: field.text({ optional: true }),
        /** What somebody may do in that organization since. */
        role: field.select({ options: organizationRoles, optional: true }),
        about: field.text({ optional: true }),
        state: field.select({ options: deedStates, default: "done" }),
        warningUntil: field.datetime({ optional: true }),
        warningSite: field.group({
          optional: true,
          fields: { id: field.text(), ownership: field.number() },
        }),
      },
      indexes: ["project", "person", "by", "organization", "warningUntil"],
    }),
    /** One record: the address in the secret ADMINISTRATOR that has become an administrator. */
    beginnings: records({
      staff: "hidden",
      fields: {
        administrator: field.text(),
        removalId: field.reference({ to: "removals", optional: true, whenDeleted: "clear" }),
      },
    }),
    searchDigests: records({
      staff: "hidden",
      fields: {
        until: field.datetime(),
        pending: field.list({ optional: true, fields: { key: field.text() } }),
        queued: field.list({ optional: true, fields: { key: field.text() } }),
      },
      indexes: ["until"],
    }),
    administratorNotices: records({
      staff: "hidden",
      fields: {
        email: field.text(),
        recipients: field.list({ fields: { email: field.text() } }),
      },
    }),
    studioChecks: records({
      staff: "hidden",
      fields: { digest: field.text(), until: field.datetime() },
    }),
    studioClaims: records({
      staff: "hidden",
      fields: {
        projectId: field.text(),
        name: field.text(),
        organizationId: field.text(),
        ownership: field.number(),
        generation: field.number(),
        restore: field.text({ optional: true }),
        requester: field.text(),
        by: field.text(),
        membership: field.text(),
        term: field.number(),
        email: field.text(),
        displaced: field.text({ optional: true }),
        reason: field.text(),
        state: field.select({
          options: [
            "opening",
            "waiting",
            "reviewed",
            "freezing",
            "frozen",
            "finishing",
            "completed",
            "cancelled",
          ],
        }),
        deadline: field.datetime({ optional: true }),
        review: field.group({
          optional: true,
          fields: {
            account: field.text(),
            email: field.text(),
            administrator: field.text(),
            method: field.text(),
            reference: field.text(),
            at: field.datetime(),
            handoff: field.boolean(),
          },
        }),
        reviewId: field.text({ optional: true }),
        invitation: field.text({ optional: true }),
        delivery: field.text({ optional: true }),
        outcome: field.text({ optional: true }),
        endedAt: field.datetime({ optional: true }),
        contacts: field.list({ optional: true, fields: { email: field.text() } }),
        failed: field.number({ default: 0 }),
        needsNotice: field.boolean({ default: false }),
        pending: field.list({ optional: true, fields: { email: field.text() } }),
      },
      indexes: ["state"],
    }),
    projects: records({
      staff: "hidden",
      fields: {
        ...projectWindows,
        name: field.text(),
        organizationId: field.reference({ to: "organizations" }),
        /** A move back to the same organization must not revive an earlier login. */
        ownership: field.number(),
        /** Reserved before a move. Runtime may have accepted it even if its reply was lost. */
        nextOwnership: field.number({ optional: true }),
        /** The destination holds a site slot until this transfer commits or releases it. */
        transferToId: field.reference({
          to: "organizations",
          optional: true,
          whenDeleted: "clear",
        }),
        transferId: field.text({ optional: true }),
        transferUntil: field.datetime({ optional: true }),
        /** A new nomination after an interrupted move consumes its reservation without ending site grants. */
        studioOwnership: field.number({ optional: true }),
        studioClaim: field.text({ optional: true }),
        /** Its database was made near there, and stays there. */
        visitors: field.select({
          options: placeNames,
          optional: true,
        }),
        takenOffline: field.boolean(),
        offlineBy: field.text({ optional: true }),
        offlineWhy: field.text({ optional: true, maxLength: 500 }),
        // The last line of `deeds` about it, for the list of all.
        changedAt: field.datetime({ optional: true }),
        lastDeedId: field.reference({ to: "deeds", optional: true, whenDeleted: "clear" }),
        /** When its data goes. An owner deleted the project. Until then, one can bring it back. */
        dataGoesAt: field.datetime({ optional: true }),
        /** Account of who deleted it. */
        deletedBy: field.text({ optional: true }),
        /** Organization that can take it over. */
        offeredToId: field.reference({
          to: "organizations",
          optional: true,
          whenDeleted: "clear",
        }),
        /** The site.offered deed records who offered it and which organization owned it. */
        offerId: field.reference({ to: "deeds", optional: true }),
        offeredBy: field.text({ optional: true }),
        offeredTerm: field.number({ optional: true }),
        /** Nobody who was removed before that is in its Studio. */
        staffCheckedAt: field.datetime(),
        /** Nobody is an owner in its Studio. */
        needsOwner: field.boolean(),
        /** Who is on its staff, and may be somebody who was removed. */
        staying: field.list({
          optional: true,
          fields: {
            email: field.text(),
            of: field.text(),
            why: field.select({ options: ["invited", "mailbox"] }),
          },
        }),
        mainDomainId: field.reference({
          to: "domains",
          optional: true,
          whenDeleted: "clear",
        }),
        mainSeenAt: field.datetime({ optional: true }),
        /** What was the main domain until it stopped working. */
        stoppedDomain: field.text({ optional: true }),
        // What visitors should get, unless it was taken offline: a build, and Pakshi's Runtime for it.
        wantedBuildId: field.reference({ to: "builds", optional: true }),
        wantedRuntime: field.text({ optional: true }),
        /** A preview approval still applies when the project waits for a missing secret. */
        reviewedRuntime: field.text({ optional: true }),
        /** The account of who began to deploy it. */
        wantedBy: field.text({ optional: true }),
        decision: field.group({ optional: true, fields: decision }),
        /** The line in `deeds` that says so. */
        wantedDeed: field.text({ optional: true }),
        /**
         * Highest release that it has had. If Cloudflare has a higher one, this record is from a
         * backup, and nothing follows it.
         */
        newestRelease: field.number({ default: 0 }),
        // What Cloudflare had online when it was asked last. Taking it offline leaves this as it is.
        liveBuildId: field.reference({ to: "builds", optional: true }),
        liveRuntime: field.text({ optional: true }),
        /** It keeps this one until an administrator gives another version to all projects. */
        triedRuntime: field.text({ optional: true }),
        /** A trial lasts only for the rollout in which it began. */
        trialFor: field.text({ optional: true }),
        /** Version that didn't work for it. */
        refusedRuntime: field.text({ optional: true }),
        /** Why it didn't work. */
        refusedRuntimeWhy: field.text({ optional: true }),
        /**
         * Version that it can't get yet. Something about the project is in the way, and not the
         * version. Its next deployment can change that.
         */
        skippedRuntime: field.text({ optional: true }),
        /** Why it can't get it. */
        skippedRuntimeWhy: field.text({ optional: true }),
        /** The ID of a backup. The site goes online once all of its data is there. */
        restoring: field.text({ optional: true }),
        /** The backup whose erasures the command checked for the wanted release. */
        restoredBackup: field.text({ optional: true }),
        rewindId: field.reference({ to: "rewinds", optional: true }),
        /** The one run that brings the project to what is wanted. Empty once it is there. */
        run: field.text({ optional: true }),
        step: field.text({ optional: true }),
        progressAt: field.datetime({ optional: true }),
        /**
         * What the platform failed at. While there is a run, it is tried again every few minutes.
         * Without one, the site is offline and nothing that was live can come back.
         */
        trouble: field.text({ optional: true }),
        refusedBuildId: field.reference({ to: "builds", optional: true }),
        /** Keys without which nobody can pay. */
        missingKeys: field.list({
          optional: true,
          fields: { company: field.text(), name: field.text() },
        }),
        /** Whether there are some, for the list of all. */
        cantPay: field.boolean(),
        /** Site exception for the one-time import of daily email limits. */
        emailsADay: field.number({ optional: true, min: 1, max: mostEmailsADay }),
      },
      unique: ["name"],
      indexes: [
        ["organizationId", "name"],
        "wantedBy",
        "offeredToId",
        "transferToId",
        "transferUntil",
        ["organizationId", "changedAt"],
        "changedAt",
        "staffCheckedAt",
        "progressAt",
        "dataGoesAt",
        "mainSeenAt",
        "liveRuntime",
        "refusedRuntime",
        "skippedRuntime",
      ],
    }),
    /** Keep both IDs after a project or organization is gone, so late usage can still be attributed. */
    projectOwnerships: records({
      staff: "hidden",
      fields: {
        projectId: field.text(),
        ownership: field.number(),
        organizationId: field.text(),
        since: field.datetime(),
        until: field.datetime({ optional: true }),
      },
      unique: [["projectId", "ownership"]],
      indexes: [["projectId", "since"]],
    }),
    transferCleanups: records({
      staff: "hidden",
      fields: {
        projectId: field.reference({ to: "projects", whenDeleted: "delete" }),
        ownership: field.number(),
      },
    }),
    /** A right that ended, until the keys and previews that end with it are closed. */
    accessCleanups: records({
      staff: "hidden",
      fields: {
        organizationId: field.reference({ to: "organizations", whenDeleted: "delete" }),
        /** Empty for a membership. It reaches all projects of the organization and ends their previews. */
        projectId: field.reference({ to: "projects", optional: true, whenDeleted: "delete" }),
        /** The ID of the grant or the membership. Nobody gets the same one again. */
        holder: field.text(),
      },
    }),
    /** A short claim while provisioning, then a week to review the exact build. */
    previews: records({
      staff: "hidden",
      fields: {
        projectId: field.reference({ to: "projects", whenDeleted: "delete" }),
        buildId: field.reference({ to: "builds", whenDeleted: "delete" }),
        runtime: field.text(),
        ready: field.group({
          optional: true,
          fields: {
            address: field.text(),
            studio: field.text(),
            release: field.number(),
          },
        }),
        until: field.datetime(),
      },
      indexes: [["projectId", "until"], "until"],
      capacity: { max: mostPreviews, per: ["projectId"] },
    }),
    builds: records({
      staff: "hidden",
      fields: {
        projectId: field.reference({ to: "projects", whenDeleted: "delete" }),
        hash: field.text(),
        /** A Git commit in Cloudflare Artifacts, or "unavailable" for files without source. */
        source: field.text(),
        // Not a reference, so that a build stays when somebody leaves.
        deployedBy: field.text({ optional: true }),
        /** Deploy key that it came with. */
        deployKey: field.text({ optional: true }),
        deployedAt: field.datetime({ optional: true }),
        problem: field.text({ optional: true }),
        turnstile: field.list({ optional: true, fields: { operation: field.text() } }),
        /** It says with which versions of the Runtime the build works. */
        format: field.number({ optional: true }),
      },
      unique: [["projectId", "hash", "source"]],
      indexes: [["projectId", "deployedAt"]],
    }),
    /** The build selected for a provider release, recorded before traffic can switch. */
    deployments: records({
      staff: "hidden",
      fields: {
        projectId: field.reference({ to: "projects", whenDeleted: "delete" }),
        release: field.number(),
        buildId: field.reference({ to: "builds", whenDeleted: "delete" }),
      },
      unique: [["projectId", "release"]],
    }),
    /** What visitors got, one line each time that it was another build. */
    releases: records({
      staff: "hidden",
      fields: {
        projectId: field.reference({ to: "projects", whenDeleted: "delete" }),
        number: field.number({ min: 1 }),
        buildId: field.reference({ to: "builds", whenDeleted: "delete" }),
        at: field.datetime(),
        // An address, so that it stays when somebody leaves.
        by: field.text({ optional: true }),
        deployKey: field.text({ optional: true }),
        /** The release that had this build before, if somebody went back to it. */
        backTo: field.number({ optional: true }),
        /** How many files are different from the release before. */
        changed: field.number({ optional: true }),
        /** Why nobody can say that. */
        noStory: field.select({ options: ["no_source", "too_many"], optional: true }),
        files: field.list({
          optional: true,
          fields: {
            path: field.text(),
            change: field.select({ options: ["added", "changed", "deleted"] }),
          },
        }),
      },
      unique: [["projectId", "number"]],
      indexes: [["projectId", "buildId"]],
    }),
    /** Each time that somebody took the records of a project back. */
    rewinds: records({
      staff: "hidden",
      fields: {
        projectId: field.reference({ to: "projects", whenDeleted: "delete" }),
        to: field.datetime(),
        // Not a reference, so that it stays when somebody leaves.
        askedBy: field.text(),
        decision: field.group({ fields: decision }),
        askedAt: field.datetime(),
        /** What Cloudflare calls the state at that time. */
        bookmark: field.text(),
        /** What Cloudflare calls the state from before, once the database is touched. */
        wayBack: field.text({ optional: true }),
        startedAt: field.datetime({ optional: true }),
        doneAt: field.datetime({ optional: true }),
        problem: field.text({ optional: true }),
      },
      indexes: [["projectId", "askedAt"]],
    }),
    /** Versions of Pakshi's Runtime. A deployment gives a project the last one that all get. */
    runtimes: records({
      staff: "hidden",
      fields: {
        name: field.text(),
        storedAt: field.datetime(),
        /** For all projects since. */
        releasedAt: field.datetime({ optional: true }),
        /** Giving the same version again starts another rollout. */
        releaseDeedId: field.reference({ to: "deeds", optional: true }),
        resetPending: field.boolean(),
        /** Stopped. It didn't work for several projects, so the others keep what they have. */
        stopped: field.boolean(),
        /** What went wrong last. */
        problem: field.text({ optional: true }),
        /** Projects that have it. */
        projectsWithIt: field.number({ default: 0 }),
        /** Projects that still get it. */
        projectsWaiting: field.number({ optional: true }),
        /** Projects for which it didn't work. */
        refusedBy: field.text({ optional: true }),
        /**
         * Projects that can't get it yet. Each says why. Its owners know if they have to deploy with
         * a newer Pakshi first.
         */
        projectsSkipped: field.number({ default: 0 }),
        /** Older than the one that all projects get. */
        isOlder: field.boolean(),
        /** Oldest format of a build that it takes. */
        oldestFormat: field.number(),
        /** Newest format of a build that it takes. */
        newestFormat: field.number(),
      },
      unique: ["name"],
    }),
    /**
     * Each time that this site itself was brought back from a backup, or its records taken back.
     */
    restores: records({
      staff: "hidden",
      fields: {
        /** The records are from. */
        from: field.datetime({ optional: true }),
        /** What is missing goes on until. Pakshi Cloud was at work until then. */
        until: field.datetime(),
        retryAt: field.datetime({ optional: true }),
        comparedAt: field.datetime({ optional: true }),
        /** The owners were told. */
        toldAt: field.datetime({ optional: true }),
      },
    }),
    /** Daily site limits saved before the Engine took over mail policy. */
    limits: records({
      staff: "hidden",
      fields: {
        emailsADay: field.number({ min: 1, max: mostEmailsADay }),
        imported: field.boolean(),
      },
    }),
    /** One record, which `restores.ts` compares with the time in the bucket. */
    lastTime: records({ staff: "hidden", fields: { time: field.datetime() } }),
    domains: records({
      staff: "hidden",
      fields: {
        hostname: field.text(),
        // The TXT record of its owner has it, so that no other project can take the domain over.
        proof: field.text(),
        projectId: field.reference({ to: "projects", whenDeleted: "delete" }),
        state: field.select({ options: ProjectDomain.fields.state.literals }),
        problem: field.text({ optional: true }),
      },
      unique: [["projectId", "hostname"]],
      capacity: { max: 10, per: ["projectId"], where: "all" },
    }),
    deployKeys: records({
      staff: "hidden",
      fields: {
        projectId: field.reference({ to: "projects", whenDeleted: "delete" }),
        name: field.text({ maxLength: 60 }),
        hash: field.text(),
        grantId: field.reference({ to: "siteGrants", whenDeleted: "delete" }),
        permissions,
        madeBy: field.text(),
        usedAt: field.datetime({ optional: true }),
      },
      unique: ["hash"],
      indexes: ["madeBy"],
      capacity: { max: 10, per: ["projectId"] },
    }),
    logins: records({
      owned: true,
      whenAccountDeleted: "delete",
      staff: "hidden",
      fields: {
        hash: field.text(),
        computer: field.text({ maxLength: 80 }),
        grant,
        usedAt: field.datetime(),
      },
      unique: ["hash"],
      indexes: ["usedAt"],
    }),
    /** Between the page that shows a code and the command that gets it. */
    loginRequests: records({
      owned: true,
      whenAccountDeleted: "delete",
      staff: "hidden",
      fields: {
        /** The hash of a secret that only one CLI has. */
        request: field.text(),
        code: field.text(),
        computer: field.text({ maxLength: 80 }),
        grant,
        tries: field.number({ default: 0, max: 5 }),
        until: field.datetime(),
      },
      unique: ["request"],
      indexes: ["until"],
    }),
  },
});
