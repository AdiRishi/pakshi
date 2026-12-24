import type { R2Bucket } from "@cloudflare/workers-types";
import { z } from "zod";

export const projectSchema = z
  .string()
  .max(40)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
export const operatorSchema = z.string().regex(/^[a-zA-Z0-9_.@-]{1,128}$/u);
export const digestSchema = z.string().regex(/^[0-9a-f]{64}$/u);

/** Names a project's data, jobs and workflow runs. Every installation in an account has its own. */
export function siteId(installation: string, project: string) {
  return installation + "-" + project;
}

export function projectOf(installation: string, site: string) {
  return site.slice(siteId(installation, "").length);
}

/**
 * Where an installation's projects are. A route can start with a `*` but not have one elsewhere,
 * so the project's name comes first.
 */
export const siteAddressSchema = z
  .string()
  .regex(/^\*[a-z0-9-]*(?:\.[a-z0-9-]+)+$/u, "Use a pattern such as *.sites.example.");

/**
 * The zone that has nothing but this installation's projects, or null if they share one with other
 * sites. Only such a zone can take in customers' own domains, because it needs a route for all.
 */
export function ownZone(address: string) {
  return address.startsWith("*.") ? address.slice(2) : null;
}

/** A project's own address. The pattern has a `*` where the name goes, such as `*.sites.example`. */
export function siteHostname(address: string, project: string) {
  return address.replace("*", project);
}

/** The project that a hostname belongs to. A custom domain isn't in the pattern. */
export function projectAt(address: string, hostname: string) {
  const [start = "", end = ""] = address.split("*");
  if (!hostname.startsWith(start) || !hostname.endsWith(end)) return null;
  return projectSchema.safeParse(hostname.slice(start.length, -end.length)).data ?? null;
}

/** Each attempt to deploy a project gets a new one. */
const attempt = "[0-9a-f]{12}";

/**
 * Names a Worker of one deployment attempt. A new name is needed because a used one can serve its
 * old code for a while. No two projects can get the same name.
 */
export function workerName(project: string, kind: "site" | "runtime", id: string) {
  return `${project}-${kind}-${id}`;
}

export function isWorkerOf(project: string, kind: "site" | "runtime", name: string) {
  return new RegExp(`^${workerName(project, kind, attempt)}$`, "u").test(name);
}

/** The uploaded pair that visitors get from one deployment. */
export const pairSchema = z.strictObject({
  buildId: digestSchema,
  deployment: z.int().positive(),
  site: z.string(),
  runtime: z.string(),
});
export type Pair = z.infer<typeof pairSchema>;

export function routeKey(project: string) {
  return `routes/${project}`;
}

export const routeSchema = pairSchema
  .extend({ project: projectSchema })
  .refine(
    ({ project, site, runtime }) =>
      isWorkerOf(project, "site", site) && isWorkerOf(project, "runtime", runtime),
    "The Workers belong to another project.",
  );
export type Route = z.infer<typeof routeSchema>;

/** Where the releases bucket keeps one of a project's files. */
export function releaseKey(project: string, key: string) {
  return `projects/${project}/${key}`;
}

/** The pair that visitors have. A project has none before its first deployment. */
export async function readRoute(bucket: R2Bucket, project: string) {
  const saved = await bucket.get(routeKey(project));
  return saved && routeSchema.parse(await saved.json());
}

/** The projects that visitors can reach, a hundred at a time. */
export async function* deployedProjects(bucket: R2Bucket) {
  const prefix = routeKey("");
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, limit: 100, ...(cursor && { cursor }) });
    if (page.objects.length) yield page.objects.map(({ key }) => key.slice(prefix.length));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}
