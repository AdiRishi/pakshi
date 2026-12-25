import { defineSite, field, records } from "pakshi";

/** Nobody has to answer for a login that nobody has used for so long. */
export const LOGIN_DAYS = 30;

export const site = defineSite({
  name: "Pakshi Cloud",
  timeZone: "UTC",
  languages: ["en"],
  email: { from: "Pakshi Cloud <cloud@mail.arishi.dev>" },
  accounts: { join: "invited" },
  pages: {
    afterSignIn: "/projects",
    look: { accent: "#006b51", font: "/fonts/schibsted-grotesk.woff2" },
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
        name: field.text(),
        projectLimit: field.number({ min: 0, default: 3, label: "Projects that it can have" }),
      },
    }),
    memberships: records({
      label: "Memberships",
      staff: "read",
      owned: true,
      whenAccountDeleted: "refuse",
      fields: {
        organizationId: field.reference({ to: "organizations" }),
        role: field.select({ options: ["admin", "developer"] }),
      },
      unique: [["accountId", "organizationId"]],
    }),
    projects: records({
      label: "Projects",
      staff: "read",
      fields: {
        name: field.text(),
        organizationId: field.reference({ to: "organizations" }),
        suspended: field.boolean(),
        // What visitors should get, unless it is suspended: a build, and Pakshi's Runtime for it.
        wantedBuildId: field.reference({ to: "builds", optional: true }),
        wantedRuntime: field.text({ optional: true, label: "Wanted version of the Runtime" }),
        // What Cloudflare had online when it was asked last. A suspension leaves it as it is.
        liveBuildId: field.reference({ to: "builds", optional: true }),
        liveRuntime: field.text({ optional: true, label: "Live version of the Runtime" }),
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
      },
      unique: ["name"],
      capacity: { max: { organizationId: "projectLimit" } },
      indexes: [["organizationId", "name"], "progressAt"],
      waiting: { trouble: { not: null } },
    }),
    builds: records({
      label: "Builds",
      staff: "read",
      fields: {
        projectId: field.reference({ to: "projects" }),
        hash: field.text(),
        // Not a reference, so that a build stays when somebody leaves.
        deployedBy: field.text({ optional: true, label: "Account of who deployed it" }),
        deployedAt: field.datetime({ optional: true }),
        release: field.number({ optional: true, label: "Release" }),
        liveAt: field.datetime({ optional: true, label: "Live since" }),
        problem: field.text({ optional: true, label: "Why it was refused" }),
      },
      unique: [["projectId", "hash"]],
      indexes: [["projectId", "deployedAt"]],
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
