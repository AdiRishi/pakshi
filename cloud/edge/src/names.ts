/** What whoever deploys a project has to know about the edge. */

/** The entrypoints that a project's Workers are bound to, each with `ProjectProps`. */
export const entrypoints = {
  /** The site's `PAKSHI`. It also needs the `release`. */
  toRuntime: "ToRuntime",
  /** The `PAKSHI` of a preview, in place of `ToRuntime`. */
  previewToRuntime: "PreviewToRuntime",
  /** The site's `WORKFLOWS`. */
  workflows: "Workflows",
  backups: "Backups",
  /** The Runtime's `SITE`. */
  toSite: "ToSite",
  /** The Runtime's `CANDIDATE`, a site that no visitor gets yet. */
  toCandidate: "ToCandidate",
  /** The Runtime's `DEPLOYERS`. It also needs the `folder`. */
  deployers: "Deployers",
  /** The Runtime's `EMAIL`. */
  email: "Email",
} as const;

/**
 * What a project's scripts are called. Cloudflare names a database after the script that has it, and
 * keeps logs and counts by a script's name, for a whole account. So each name starts with that of the
 * installation, and two of them in one account can have a project with the same name. An installation
 * has no hyphen in its name, and a project never two in a row, so no two scripts get the same one.
 */
export const scriptNames = {
  /** The site and its candidate, each in a namespace of its own, and a preview. */
  site: (installation: string, name: string) => `${installation}-${name}`,
  runtime: (installation: string, name: string) => `${installation}-${name}--pakshi`,
};
/** The project or the preview of one of these scripts. */
export const nameInScript = (installation: string, script: string) =>
  script.slice(installation.length + 1).replace(/--pakshi$/u, "");

/** Which project asks. Only the platform writes the bindings, so nobody can name another one. */
export interface ProjectProps {
  readonly project: string;
}

/**
 * A name for the script of a preview, which is the start of its address. A project's name never has
 * two hyphens, so it can't be the address of a project. Nobody can guess the end.
 */
export const newPreviewName = (project: string) => `${project}--${crypto.randomUUID().slice(-12)}`;
export const isPreviewName = (name: string) => /^[a-z0-9-]+--[0-9a-f]{12}$/u.test(name);

/** The keys of the KV namespace. */
export const directory = {
  /** While the site is online, so that its workflows go on. The value means nothing. */
  online: (name: string) => `online:${name}`,
  /** The project of this name was deleted, and nobody gets the name again. */
  gone: (name: string) => `gone:${name}`,
  /** For visitors. The value is the name of the project. */
  domain: (hostname: string) => `domain:${hostname}`,
  /** `Limits` of `cloud/contract` as JSON, once an administrator has changed one. */
  limits: "limits",
};

/** What `runWorkflow` answers in place of a site that isn't online. */
export const offlineAnswer = "offline";

/** How many codes for signing in a project may send in a day. Its Runtime knows, and stops strangers before. */
export const codesADay = 2_000;
