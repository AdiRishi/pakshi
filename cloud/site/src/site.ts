import { defineSite, field, records } from "pakshi";

/** So that one page shows them all. */
export const mostPeople = 100;
export const longestName = 60;
const role = field.select({ options: ["admin", "developer"] });

export const site = defineSite({
  name: "Pakshi Cloud",
  timeZone: "UTC",
  languages: ["en"],
  email: { from: "Pakshi Cloud <cloud@mail.arishi.dev>" },
  accounts: {
    join: "invited",
    fields: {
      guest: field.boolean({
        readOnly: true,
        label: "Guest",
        help: "Somebody else invited them to a project or an organization. Take it away, and they get an organization of their own the next time that they open the website.",
      }),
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
    // What the stack of cloud/infra printed, as JSON.
    "INSTALLATION",
    // The account of the projects, and what may change it.
    "CLOUDFLARE_ACCOUNT",
    "CLOUDFLARE_TOKEN",
    // Every project's own secrets follow from it, so it never changes.
    "MASTER_SECRET",
    "BUILDS_KEY_ID",
    "BUILDS_KEY_SECRET",
    // The version of Pakshi's Runtime that a deployment gives to a project.
    "RUNTIME_VERSION",
  ],
  data: {
    organizations: records({
      label: "Organizations",
      staff: "read",
      fields: {
        // It is in the subject of invitations.
        name: field.text({ maxLength: longestName }),
        projectLimit: field.number({ min: 0, default: 3, label: "Projects that it can have" }),
        // One of its admins. Whoever leaves hands this over first, so there always is one. It goes
        // with their account, unless a project or somebody else still needs it.
        keeperId: field.reference({
          to: "memberships",
          optional: true,
          whenDeleted: "delete",
          label: "Admin who can't just leave",
        }),
        // Not a reference, so that the organization stays when this person leaves. Somebody who takes
        // a project over after that gets another one, without it.
        madeFor: field.text({ optional: true, label: "Account of its first admin" }),
      },
      unique: ["madeFor"],
    }),
    memberships: records({
      label: "Memberships",
      staff: "read",
      owned: true,
      whenAccountDeleted: "refuseIfUsed",
      fields: {
        organizationId: field.reference({ to: "organizations" }),
        role,
      },
      unique: [["accountId", "organizationId"]],
      capacity: { max: mostPeople, per: ["organizationId"] },
      indexes: ["organizationId"],
    }),
    /** For people who work on one project, and don't see the others of the organization. */
    projectMemberships: records({
      label: "Memberships in one project",
      staff: "read",
      owned: true,
      fields: {
        projectId: field.reference({ to: "projects", whenDeleted: "delete" }),
        // It only counts while the project is in this one. Whoever takes a project over gets nobody.
        organizationId: field.reference({ to: "organizations", whenDeleted: "delete" }),
        role,
      },
      unique: [["accountId", "projectId", "organizationId"]],
      capacity: { max: mostPeople, per: ["projectId", "organizationId"] },
      indexes: ["projectId", ["accountId", "organizationId"]],
    }),
    projects: records({
      label: "Projects",
      staff: "read",
      fields: {
        name: field.text(),
        organizationId: field.reference({ to: "organizations" }),
        suspended: field.boolean(),
        dataGoesAt: field.datetime({
          optional: true,
          label: "When its data goes",
          help: "An admin deleted the project. Until then, one can bring it back.",
        }),
        deletedBy: field.text({ optional: true, label: "Account of who deleted it" }),
        // One person, so that a link in the wrong hands gives nothing away.
        offeredTo: field.text({ optional: true, label: "Account that can take it over" }),
        offeredBy: field.text({ optional: true, label: "Account of who offered it" }),
        offerEndsAt: field.datetime({ optional: true, label: "When the offer ends" }),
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
        // What Cloudflare had online when it was asked last. A suspension leaves it as it is.
        liveBuildId: field.reference({ to: "builds", optional: true }),
        liveRuntime: field.text({ optional: true, label: "Live version of the Runtime" }),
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
      capacity: { max: { organizationId: "projectLimit" }, when: { dataGoesAt: null } },
      indexes: [
        ["organizationId", "name"],
        "progressAt",
        "dataGoesAt",
        "mainSeenAt",
        "previewUntil",
      ],
      waiting: { trouble: { not: null } },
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
      },
      unique: [["projectId", "hash"]],
      indexes: [["projectId", "deployedAt"]],
    }),
    domains: records({
      label: "Domains",
      staff: "read",
      fields: {
        hostname: field.text(),
        projectId: field.reference({ to: "projects", whenDeleted: "delete" }),
        state: field.select({ options: ["unproven", "waiting", "ready"] }),
        problem: field.text({ optional: true, label: "What Cloudflare says" }),
      },
      unique: [["projectId", "hostname"]],
      capacity: { max: 10, per: ["projectId"] },
    }),
    deployKeys: records({
      staff: "hidden",
      fields: {
        projectId: field.reference({ to: "projects", whenDeleted: "delete" }),
        name: field.text({ maxLength: 60 }),
        hash: field.text(),
        // It works as long as this person is an admin of the project.
        madeBy: field.text(),
        usedAt: field.datetime({ optional: true }),
      },
      unique: ["hash"],
      indexes: ["madeBy"],
      capacity: { max: 10, per: ["projectId"] },
    }),
    logins: records({
      owned: true,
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
