import { operatorSchema, projectSchema } from "@repo/domains";
import { z } from "zod";

import {
  credentialScopeSchema,
  organizationRoleSchema,
  projectRoleSchema,
  projectScopeSchema,
  registeredProjectSchema,
} from "./registry.ts";

export const sessionScopeSchema = z.enum([
  ...projectScopeSchema.options,
  "projects.create",
  "organizations.manage",
  "credentials.manage",
]);
export type SessionScope = z.infer<typeof sessionScopeSchema>;

export const accountEmailSchema = z.string().trim().max(254).toLowerCase().pipe(z.email());
export const organizationSchema = z.strictObject({
  organization: operatorSchema,
  role: organizationRoleSchema,
  personal: z.boolean(),
});
export const cloudProjectSchema = registeredProjectSchema.extend({
  site: z.url(),
  studio: z.url(),
});
export const visibleProjectSchema = cloudProjectSchema.extend({ role: projectRoleSchema });

export const loginRequestSchema = z.strictObject({
  project: projectSchema.optional(),
  readOnly: z.boolean().default(false),
});
export const pairingCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-F0-9]{6}-[A-F0-9]{6}$/u);
export const cliTokenSchema = z.string().regex(/^pk_cli_[0-9a-f]{64}$/u);
export const loginChallengeSchema = z.strictObject({
  code: pairingCodeSchema,
  token: cliTokenSchema,
  expiresAt: z.int().positive(),
});
export const sessionScopesSchema = z.strictObject({
  project: projectSchema.nullable(),
  organization: operatorSchema.nullable(),
  scopes: z.array(sessionScopeSchema),
  expiresAt: z.int().positive(),
});
export type SessionScopes = z.infer<typeof sessionScopesSchema>;

export const loginApprovalSchema = sessionScopesSchema.omit({ expiresAt: true }).extend({
  code: pairingCodeSchema,
});
export type LoginApproval = z.infer<typeof loginApprovalSchema>;
export const projectInputSchema = z.strictObject({
  project: projectSchema,
  organization: operatorSchema,
});
export const grantInputSchema = z.strictObject({
  email: accountEmailSchema,
  role: projectRoleSchema.nullable(),
  revision: z.int().positive(),
});
/** People who only work in the Studio are invited there, with their permissions. */
export const invitedRoleSchema = projectRoleSchema.exclude(["staff"]);
export const projectInvitationSchema = z.strictObject({
  email: accountEmailSchema,
  role: invitedRoleSchema,
});
export const organizationInvitationSchema = z.strictObject({
  email: accountEmailSchema,
  role: organizationRoleSchema,
});
export const membershipInputSchema = z.strictObject({
  email: accountEmailSchema,
  role: organizationRoleSchema.nullable(),
});
export const credentialInputSchema = z.strictObject({
  scopes: z
    .array(credentialScopeSchema)
    .min(1)
    .max(credentialScopeSchema.options.length)
    .refine((scopes) => new Set(scopes).size === scopes.length),
  expiresAt: z.int().positive(),
});
export const issuedCredentialSchema = credentialInputSchema.extend({
  id: z.uuid(),
  credential: z.string().regex(/^[0-9a-f]{64}$/u),
});

export const organizationMemberSchema = z.strictObject({
  email: accountEmailSchema,
  role: organizationRoleSchema,
});
export const projectMemberSchema = z.strictObject({
  email: accountEmailSchema,
  role: projectRoleSchema,
  organizationRole: organizationRoleSchema.nullable(),
});
