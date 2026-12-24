import { operatorSchema, projectSchema } from "@repo/domains";
import { z } from "zod";

export const organizationRoleSchema = z.enum(["owner", "admin", "member"]);
export type OrganizationRole = z.infer<typeof organizationRoleSchema>;

export const projectRoleSchema = z.enum(["reader", "builder", "publisher", "admin", "staff"]);
export type ProjectRole = z.infer<typeof projectRoleSchema>;

export const credentialScopeSchema = z.enum(["source.read", "source.write", "publish"]);
export type CredentialScope = z.infer<typeof credentialScopeSchema>;
export const projectScopeSchema = z.enum([
  ...credentialScopeSchema.options,
  "diagnose",
  "manage",
  "staff",
]);
export type ProjectScope = z.infer<typeof projectScopeSchema>;
/** What a login for investigating a problem may do. */
export const readOnlyScopes: readonly string[] = ["source.read", "diagnose"];

export type ProjectActor = { account: string } | { credential: string };
export const registeredProjectSchema = z.strictObject({
  project: projectSchema,
  organization: operatorSchema,
  revision: z.int().positive(),
});
export type RegisteredProject = z.infer<typeof registeredProjectSchema>;
