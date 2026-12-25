/** What whoever deploys a project has to know about the edge. */

/** The entrypoints that a project's Workers are bound to, each with `ProjectProps`. */
export const entrypoints = {
  /** The site's `PAKSHI`. It also needs the `release`. */
  toRuntime: "ToRuntime",
  /** The `PAKSHI` of a preview, in place of `ToRuntime`. */
  previewToRuntime: "PreviewToRuntime",
  /** The site's `WORKFLOWS`. */
  workflows: "Workflows",
  /** The Runtime's `SITE`. */
  toSite: "ToSite",
  /** The Runtime's `CANDIDATE`, a site that no visitor gets yet. */
  toCandidate: "ToCandidate",
  /** The Runtime's `JOBS`. */
  jobQueue: "JobQueue",
  /** The Runtime's `EMAIL`. */
  email: "Email",
} as const;

/** Which project asks. Only the platform writes the bindings, so nobody can name another one. */
export interface ProjectProps {
  readonly project: string;
}

/**
 * The name of a preview's script, which is the start of its address. A project's name never has two
 * hyphens, so it can't be the address of a project. `secret` has 12 characters that nobody can guess.
 */
export const previewName = (project: string, secret: string) => `${project}--${secret}`;
export const isPreviewName = (name: string) => /^[a-z0-9-]+--[0-9a-f]{12}$/u.test(name);

/** The keys of the KV namespace. */
export const directory = {
  /** For the clock, while the site is online. The value means nothing. */
  project: (name: string) => `project:${name}`,
  /** The project of this name was deleted, and nobody gets the name again. */
  gone: (name: string) => `gone:${name}`,
  /** For visitors. The value is the name of the project. */
  domain: (hostname: string) => `domain:${hostname}`,
};

/** What `runWorkflow` answers in place of a site that isn't online. */
export const offlineAnswer = "offline";

/** On the Studio domain, a request with it goes to the Runtime that is being tested. */
export const candidateHeaderName = "Pakshi-Candidate";
