import {
  digestSchema,
  domainClaimSchema,
  hostnameSchema,
  operatorSchema,
  routeSchema,
  targetSchema,
} from "@repo/domains";
import { z } from "zod";

import { releaseRole } from "./registry.ts";

export * from "./registry.ts";
export * from "./accounts.ts";

const grant = z.strictObject({
  operator: operatorSchema,
  role: releaseRole.or(z.literal("staff")),
});

export const projectAccessSchema = targetSchema.extend({
  owner: operatorSchema,
  grants: z.array(grant).default([]),
  expiresAt: z.int().positive().optional(),
});

const project = projectAccessSchema
  .extend({
    hostname: hostnameSchema,
    accessDigest: digestSchema,
  })
  .strict()
  .refine(
    (p) => (p.environment === "preview") === (p.expiresAt !== undefined),
    "Only previews need an expiry time.",
  );

export type Project = z.infer<typeof project>;

export const controlConfigSchema = z
  .strictObject({
    operators: z.array(z.strictObject({ id: operatorSchema, tokenHash: digestSchema })),
    projects: z.array(project),
  })
  .refine(({ operators, projects }) => {
    const ids = new Set(operators.map((o) => o.id));
    return (
      ids.size === operators.length &&
      new Set(operators.map((o) => o.tokenHash)).size === operators.length &&
      new Set(projects.map((p) => p.project)).size === projects.length &&
      new Set(projects.map((p) => p.hostname)).size === projects.length &&
      projects.every(
        ({ owner, grants }) =>
          ids.has(owner) &&
          grants.every((g) => g.operator !== owner && ids.has(g.operator)) &&
          new Set(grants.map((g) => g.operator)).size === grants.length,
      )
    );
  }, "Projects, hostnames and credentials must be unique. Check all owners and grants.");

export type ControlConfig = z.infer<typeof controlConfigSchema>;

export const domainStatusSchema = z.union([
  domainClaimSchema.extend({ state: z.literal("active") }),
  z.strictObject({ state: z.literal("detached"), generation: z.uuid() }),
  z.null(),
]);
export type DomainStatus = z.infer<typeof domainStatusSchema>;

export const currentSchema = z.object({
  owner: operatorSchema,
  hostname: hostnameSchema,
  environment: targetSchema.shape.environment,
  expiresAt: z.int().positive().optional(),
  role: releaseRole.or(z.literal("owner")),
  route: routeSchema.nullable(),
});

const activation = z.strictObject({
  owner: operatorSchema,
  hostname: hostnameSchema,
  environment: targetSchema.shape.environment,
  deployment: z.int().nonnegative(),
  buildId: digestSchema,
  expectedReady: digestSchema,
  schema: digestSchema.optional(),
});
export const activationSchema = z.discriminatedUnion("upgradeRuntime", [
  activation.extend({ attempt: z.uuid(), upgradeRuntime: z.undefined().optional() }),
  activation.extend({ attempt: z.uuidv4(), upgradeRuntime: z.literal(true) }),
]);

export type Activation = z.infer<typeof activationSchema>;
export const buildListSchema = z.array(digestSchema);
export const maxUploadBytes = 8 * 1024 * 1024;
export type Current = z.infer<typeof currentSchema>;
