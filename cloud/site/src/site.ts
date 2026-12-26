import { placeNames } from "@repo/definition/hosting";
import { defineSite, field, records } from "pakshi";

import { deedStates, deeds } from "./deeds/kinds";
import { organization } from "./organization";

export const longestName = 60;

export const site = defineSite({
  name: `Pakshi at ${organization.name}`,
  timeZone: "UTC",
  languages: ["en"],
  email: { from: `Pakshi at ${organization.name} <${organization.email}>` },
  accounts: {
    join: { domains: organization.domains },
    signInWith: organization.signInWith,
    fields: {
      // As long as there is one team, whoever comes for the first time gets into it.
      hasArrived: field.boolean({ visitor: "hidden", label: "Has opened the website" }),
    },
  },
  pages: {
    signIn: "/sign-in",
    afterSignIn: "/projects",
    account: "/account",
    // The colours of `styles.css`.
    look: {
      accent: "#006b51",
      background: "#ffffff",
      text: "#0a2627",
      dark: { background: "#0c2121", accent: "#58dcb9", text: "#e6f0ed" },
      font: "/fonts/schibsted-grotesk.woff2",
    },
  },
  secrets: [
    // The address of the first administrator. Another one makes that person an administrator too.
    "ADMINISTRATOR",
    // What the stack of cloud/infra printed, as JSON.
    "INSTALLATION",
    // The account of the projects.
    "CLOUDFLARE_ACCOUNT",
    // It can delete every project, so it belongs nowhere else. It edits Workers Scripts, Workers R2
    // Storage, Workers KV Storage, Vectorize and Artifacts in the account of the projects. For the
    // domains of customers, it also edits SSL and Certificates in the zone of SITES_DOMAIN.
    "CLOUDFLARE_TOKEN",
    // An R2 API token with "Object Read & Write", only for the bucket `<CLOUD_NAME>-builds`.
    "BUILDS_KEY_ID",
    "BUILDS_KEY_SECRET",
  ],
  data: {
    teams: records({
      label: "Teams",
      staff: "read",
      fields: { name: field.text({ maxLength: longestName }) },
      unique: ["name"],
    }),
    memberships: records({
      label: "Memberships",
      staff: "read",
      owned: true,
      whenAccountDeleted: "delete",
      fields: {
        teamId: field.reference({ to: "teams", whenDeleted: "delete" }),
        role: field.select({ options: ["developer", "lead"] }),
      },
      unique: [["accountId", "teamId"]],
      indexes: ["teamId"],
    }),
    /** They look after the installation, and may do in each team what its leads do. */
    administrators: records({
      label: "Administrators",
      staff: "read",
      owned: true,
      // Only another one can take this away, so there always is one.
      whenAccountDeleted: "refuseIfUsed",
      fields: { since: field.datetime() },
      unique: ["accountId"],
    }),
    /**
     * Those who were removed. Their accounts are blocked, and they have to go from the staff of each
     * project, also of one whose records somebody takes back to an earlier time.
     */
    removals: records({
      label: "People who were removed",
      staff: "read",
      fields: {
        // Not a reference, because `site.system.accounts` doesn't know somebody who is blocked.
        person: field.text(),
        name: field.text({ optional: true }),
        /** All that they had, and first the one that they had last. */
        addresses: field.list({ fields: { email: field.text() } }),
        /** Theirs, and those that they had before and have deleted. */
        accounts: field.list({ fields: { account: field.text() } }),
        /** The teams that they were in. */
        teams: field.list({ optional: true, fields: { team: field.text() } }),
        /** An administrator, who could see the previews of all teams. */
        isEverywhere: field.boolean(),
        by: field.text({ label: "Who removed them" }),
        at: field.datetime(),
        // What is still to do has no time here. `people/removal.ts` goes on with it.
        blockedAt: field.datetime({ optional: true, label: "Their account was closed" }),
        stoppedAt: field.datetime({
          optional: true,
          label: "What they had begun was stopped",
        }),
      },
      unique: ["person"],
      indexes: ["at"],
    }),
    /** Who did what. A line that says that something began changes once it is known how it ended. */
    deeds: records({
      label: "Who did what",
      staff: "read",
      fields: {
        what: field.select({ options: deeds }),
        // No references, so that a line stays when a person, a project or a team goes.
        person: field.text({ optional: true }),
        by: field.text({ label: "Address of who did it" }),
        deployKey: field.text({ optional: true }),
        project: field.text({ optional: true }),
        projectName: field.text({ optional: true }),
        team: field.text({ optional: true, label: "Team that had the project then" }),
        about: field.text({ optional: true }),
        state: field.select({ options: deedStates, default: "done" }),
      },
      indexes: ["project", "person", "by"],
    }),
    /** One record: the address in the secret ADMINISTRATOR that has become an administrator. */
    beginnings: records({ staff: "hidden", fields: { administrator: field.text() } }),
    projects: records({
      label: "Projects",
      staff: "read",
      fields: {
        name: field.text(),
        teamId: field.reference({ to: "teams" }),
        visitors: field.select({
          options: placeNames,
          optional: true,
          label: "Where most visitors are",
          help: "Its database was made near there, and stays there.",
        }),
        suspended: field.boolean(),
        dataGoesAt: field.datetime({
          optional: true,
          label: "When its data goes",
          help: "A lead deleted the project. Until then, one can bring it back.",
        }),
        deletedBy: field.text({ optional: true, label: "Account of who deleted it" }),
        offeredToId: field.reference({
          to: "teams",
          optional: true,
          whenDeleted: "clear",
          label: "Team that can take it over",
        }),
        offeredBy: field.text({ optional: true, label: "Account of who offered it" }),
        staffCheckedAt: field.datetime({
          label: "Last time that its staff were compared",
          help: "Nobody who was removed before that is in its Studio.",
        }),
        needsOwner: field.boolean({ label: "Its Studio has no owner any more" }),
        staying: field.list({
          optional: true,
          label: "On its staff, and maybe somebody who was removed",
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
          label: "Main domain",
        }),
        mainSeenAt: field.datetime({ optional: true, label: "Last look at the main domain" }),
        // What visitors should get, unless it is suspended: a build, and Pakshi's Runtime for it.
        wantedBuildId: field.reference({ to: "builds", optional: true }),
        wantedRuntime: field.text({ optional: true, label: "Wanted version of the Runtime" }),
        wantedBy: field.text({ optional: true, label: "Account of who began to deploy it" }),
        // The line in `deeds` that says so.
        wantedDeed: field.text({ optional: true }),
        newestRelease: field.number({
          default: 0,
          label: "Highest release that it has had",
          help: "If Cloudflare has a higher one, this record is from a backup, and nothing follows it.",
        }),
        // What Cloudflare had online when it was asked last. A suspension leaves it as it is.
        liveBuildId: field.reference({ to: "builds", optional: true }),
        liveRuntime: field.text({ optional: true, label: "Live version of the Runtime" }),
        triedRuntime: field.text({
          optional: true,
          label: "Version of the Runtime that it tries",
          help: "It keeps this one until the operator gives another version to all projects.",
        }),
        refusedRuntime: field.text({ optional: true, label: "Version that didn't work for it" }),
        refusedRuntimeWhy: field.text({ optional: true, label: "Why it didn't work" }),
        skippedRuntime: field.text({
          optional: true,
          label: "Version that it can't get yet",
          help: "Something about the project is in the way, and not the version. Its next deployment can change that.",
        }),
        skippedRuntimeWhy: field.text({ optional: true, label: "Why it can't get it" }),
        restoring: field.text({
          optional: true,
          label: "Backup that is being restored",
          help: "Its ID. The site goes online once all of the data is there.",
        }),
        rewindId: field.reference({ to: "rewinds", optional: true, label: "Open rewind" }),
        // Its only preview: a build at an address of its own, until a time.
        previewAddress: field.text({ optional: true, label: "Address of its preview" }),
        previewBuildId: field.reference({ to: "builds", optional: true, label: "Its preview" }),
        previewUntil: field.datetime({ optional: true, label: "When its preview ends" }),
        run: field.text({
          optional: true,
          help: "The one run that brings the project to what is wanted. Empty once it is there.",
        }),
        step: field.text({ optional: true, label: "What happens now" }),
        progressAt: field.datetime({ optional: true, label: "Last sign of the run" }),
        trouble: field.text({
          optional: true,
          label: "What the platform failed at",
          help: "While there is a run, it is tried again every few minutes. Without one, the site is offline and nothing that was live can come back.",
        }),
        refusedBuildId: field.reference({ to: "builds", optional: true }),
        missingKeys: field.list({
          optional: true,
          label: "Keys without which nobody can pay",
          fields: { company: field.text(), name: field.text() },
        }),
      },
      unique: ["name"],
      indexes: [
        ["teamId", "name"],
        "wantedBy",
        "offeredToId",
        "staffCheckedAt",
        "progressAt",
        "dataGoesAt",
        "mainSeenAt",
        "liveRuntime",
        "refusedRuntime",
        "skippedRuntime",
        "previewUntil",
      ],
      todo: { trouble: { not: null } },
    }),
    builds: records({
      label: "Builds",
      staff: "read",
      fields: {
        projectId: field.reference({ to: "projects", whenDeleted: "delete" }),
        hash: field.text(),
        commit: field.text({
          optional: true,
          label: "Commit",
          help: "What it was built from, in the project's repository in Cloudflare Artifacts.",
        }),
        // Not a reference, so that a build stays when somebody leaves.
        deployedBy: field.text({ optional: true, label: "Account of who deployed it" }),
        deployKey: field.text({ optional: true, label: "Deploy key that it came with" }),
        deployedAt: field.datetime({ optional: true }),
        release: field.number({ optional: true, label: "Release" }),
        liveAt: field.datetime({ optional: true, label: "Live since" }),
        problem: field.text({ optional: true, label: "Why it was refused" }),
        format: field.number({
          optional: true,
          label: "Format",
          help: "It says with which versions of the Runtime the build works.",
        }),
      },
      unique: [["projectId", "hash"]],
      indexes: [["projectId", "deployedAt"]],
    }),
    /** Each time that somebody took the records of a project back. */
    rewinds: records({
      label: "Rewinds",
      staff: "read",
      fields: {
        projectId: field.reference({ to: "projects", whenDeleted: "delete" }),
        to: field.datetime(),
        // Not a reference, so that it stays when somebody leaves.
        askedBy: field.text({ label: "Account of who asked for it" }),
        askedAt: field.datetime(),
        /** What Cloudflare calls the state at that time. */
        bookmark: field.text(),
        /** What Cloudflare calls the state from before, once the database is touched. */
        wayBack: field.text({ optional: true }),
        startedAt: field.datetime({ optional: true }),
        doneAt: field.datetime({ optional: true }),
        problem: field.text({ optional: true, label: "Why it failed" }),
      },
      indexes: [["projectId", "askedAt"]],
    }),
    /** Versions of Pakshi's Runtime. A deployment gives a project the last one that all get. */
    runtimes: records({
      label: "Versions of the Runtime",
      staff: "read",
      fields: {
        name: field.text({ label: "Version" }),
        storedAt: field.datetime({ label: "Published" }),
        releasedAt: field.datetime({ optional: true, label: "For all projects since" }),
        stopped: field.boolean({
          label: "Stopped",
          help: "It didn't work for several projects, so the others keep what they have.",
        }),
        problem: field.text({ optional: true, label: "What went wrong last" }),
        projectsWithIt: field.number({ default: 0, label: "Projects that have it" }),
        projectsWaiting: field.number({ optional: true, label: "Projects that still get it" }),
        refusedBy: field.text({ optional: true, label: "Projects for which it didn't work" }),
        projectsSkipped: field.number({
          default: 0,
          label: "Projects that can't get it yet",
          help: "Each says why. Its leads know if they have to deploy with a newer Pakshi first.",
        }),
        isOlder: field.boolean({
          label: "Older than the one that all projects get",
        }),
        oldestFormat: field.number({ label: "Oldest format of a build that it takes" }),
        newestFormat: field.number({ label: "Newest format of a build that it takes" }),
      },
      unique: ["name"],
      todo: { problem: { not: null } },
    }),
    /** Each time that this site itself was brought back from a backup, or its records taken back. */
    restores: records({
      label: "Restores of Pakshi Cloud",
      staff: "read",
      fields: {
        from: field.datetime({ optional: true, label: "The records are from" }),
        until: field.datetime({
          label: "What is missing goes on until",
          help: "Pakshi Cloud was at work until then.",
        }),
        toldAt: field.datetime({ optional: true, label: "The leads were told" }),
      },
      todo: { toldAt: null },
    }),
    /** One record, which `restores.ts` compares with the time in the bucket. */
    lastTime: records({ staff: "hidden", fields: { time: field.datetime() } }),
    domains: records({
      label: "Domains",
      staff: "read",
      fields: {
        hostname: field.text(),
        // The TXT record of its owner has it, so that no other project can take the domain over.
        proof: field.text(),
        projectId: field.reference({ to: "projects", whenDeleted: "delete" }),
        state: field.select({ options: ["unproven", "waiting", "ready"] }),
        problem: field.text({ optional: true, label: "What Cloudflare says" }),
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
        // It works as long as this person leads the team.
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
        tries: field.number({ default: 0, max: 5 }),
        until: field.datetime(),
      },
      unique: ["request"],
      indexes: ["until"],
    }),
  },
});
