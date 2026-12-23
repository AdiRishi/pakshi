import { createHash } from "node:crypto";

import { z } from "zod";

export const projectSchema = z
  .string()
  .max(40)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
export const operatorSchema = z.string().regex(/^[a-zA-Z0-9_.@-]{1,128}$/u);
export const hostnameSchema = z.hostname().max(253).toLowerCase();
export const digestSchema = z.string().regex(/^[0-9a-f]{64}$/u);

export const targetSchema = z.object({
  project: projectSchema,
  environment: z.enum(["production", "preview"]),
});
export type Target = z.infer<typeof targetSchema>;

export function runtimeName({ project, environment }: Target) {
  return `runtime-${environment}-${project}`;
}

export const gatewayPropsSchema = targetSchema
  .extend({ runtime: z.string(), nonce: digestSchema })
  .strict()
  .refine((props) => props.runtime === runtimeName(props), "Unexpected Runtime");

export function readinessProof(nonce: string, runId: string) {
  return createHash("sha256")
    .update(JSON.stringify([nonce, runId]))
    .digest("hex");
}

const releaseSchema = targetSchema.extend({
  buildId: digestSchema,
  deployment: z.int().positive(),
  attempt: z.uuid(),
});

export function siteName({
  project,
  environment,
  buildId,
  deployment,
  attempt,
}: z.infer<typeof releaseSchema>) {
  const id = createHash("sha256")
    .update(JSON.stringify([project, environment, buildId, deployment, attempt]))
    .digest("hex");
  return `site-${buildId.slice(0, 12)}-${deployment.toString(36)}-${id.slice(0, 32)}`;
}

export function routeKey(hostname: string) {
  return `routes/${hostname}`;
}

const route = releaseSchema.extend({
  hostname: hostnameSchema,
  runtime: z.string(),
  site: z.string(),
  owner: operatorSchema,
  activatedBy: operatorSchema,
  accessDigest: digestSchema,
});

export const routeSchema = z
  .discriminatedUnion("environment", [
    route.extend({ environment: z.literal("production") }).strict(),
    route.extend({ environment: z.literal("preview"), expiresAt: z.int().positive() }).strict(),
  ])
  .refine((record) => record.runtime === runtimeName(record), "Unexpected Runtime")
  .refine((record) => record.site === siteName(record), "Unexpected Site Worker");
export type Route = z.infer<typeof routeSchema>;

export function previewKey(route: Route, token: string) {
  const digest = createHash("sha256")
    .update(JSON.stringify([route.hostname, route.site, route.owner, token]))
    .digest("hex");
  return "draft-previews/" + digest;
}
