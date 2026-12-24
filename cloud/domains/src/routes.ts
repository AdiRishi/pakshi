import { createHash } from "node:crypto";

import { z } from "zod";

export const projectSchema = z
  .string()
  .max(40)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
export const operatorSchema = z.string().regex(/^[a-zA-Z0-9_.@-]{1,128}$/u);
export const digestSchema = z.string().regex(/^[0-9a-f]{64}$/u);

export const targetSchema = z.object({
  project: projectSchema,
  environment: z.enum(["production", "preview"]),
});
export type Target = z.infer<typeof targetSchema>;

/** Names a project's data, jobs and workflow runs. Every installation in an account has its own. */
export function siteId(installation: string, { project }: Pick<Target, "project">) {
  return installation + "-" + project;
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

const route = targetSchema.extend({
  ...pairSchema.shape,
  accessDigest: digestSchema,
});

export const routeSchema = z
  .discriminatedUnion("environment", [
    route.extend({ environment: z.literal("production") }).strict(),
    route.extend({ environment: z.literal("preview"), expiresAt: z.int().positive() }).strict(),
  ])
  .refine(
    ({ project, site, runtime }) =>
      isWorkerOf(project, "site", site) && isWorkerOf(project, "runtime", runtime),
    "The Workers belong to another project.",
  );
export type Route = z.infer<typeof routeSchema>;

export function previewKey(route: Route, token: string) {
  const digest = createHash("sha256")
    .update(JSON.stringify([route.project, route.site, token]))
    .digest("hex");
  return "draft-previews/" + digest;
}
