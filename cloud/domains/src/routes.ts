import { createHash } from "node:crypto";

import { revisionSchema } from "@repo/workflow-protocol";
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

export function runtimeName({ project, environment }: Target, attempt?: string) {
  if (attempt === undefined) return `runtime-${environment}-${project}`;
  const id = createHash("sha256")
    .update(JSON.stringify([project, environment, attempt]))
    .digest("hex");
  return "runtime-" + id.slice(0, 40);
}

const runtimeBinding = targetSchema.extend({
  runtime: z.string(),
  runtimeAttempt: z.uuidv4().optional(),
  /** The prepared release this site was built for. */
  schema: digestSchema,
});

function matchesRuntime(binding: z.infer<typeof runtimeBinding>) {
  return binding.runtime === runtimeName(binding, binding.runtimeAttempt);
}

export const gatewayPropsSchema = runtimeBinding
  .extend({
    nonce: digestSchema,
    deployment: z.int().positive(),
    /** The Site Worker itself, so the Runtime can call the code of the same release. */
    site: z.string().regex(/^site-[a-f0-9]{12}-[a-z0-9]+-[a-f0-9]{32}$/u),
  })
  .strict()
  .refine(matchesRuntime, "Unexpected Runtime");

interface Identity {
  readonly nonce: string;
  readonly runId: string;
  readonly runtimeAttempt?: string | undefined;
  readonly schema: string;
  readonly site: string;
}

export function readinessProof({ nonce, runId, runtimeAttempt, schema, site }: Identity) {
  const identity = [nonce, runId, runtimeAttempt ?? null, schema, site];
  return createHash("sha256").update(JSON.stringify(identity)).digest("hex");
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
  ...runtimeBinding.shape,
  previousBuildId: digestSchema.optional(),
  installationBuild: digestSchema,
  workflows: z.array(revisionSchema).optional(),
  hostname: hostnameSchema,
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
  .refine(matchesRuntime, "Unexpected Runtime")
  .refine((record) => record.site === siteName(record), "Unexpected Site Worker");
export type Route = z.infer<typeof routeSchema>;

export function previewKey(route: Route, token: string) {
  const digest = createHash("sha256")
    .update(JSON.stringify([route.hostname, route.site, route.owner, token]))
    .digest("hex");
  return "draft-previews/" + digest;
}
