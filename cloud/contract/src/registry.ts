import { operatorSchema, projectSchema } from "@repo/domains";
import { z } from "zod";

export const organizationRoleSchema = z.enum(["owner", "admin", "member"]);
export type OrganizationRole = z.infer<typeof organizationRoleSchema>;

export const releaseRole = z.enum(["reader", "builder", "publisher"]);
export const projectRoleSchema = z.enum([...releaseRole.options, "admin", "staff"]);
export type ProjectRole = z.infer<typeof projectRoleSchema>;

export const credentialScopeSchema = z.enum(["source.read", "source.write", "publish"]);
export type CredentialScope = z.infer<typeof credentialScopeSchema>;
export const projectScopeSchema = z.enum([...credentialScopeSchema.options, "manage", "staff"]);
export type ProjectScope = z.infer<typeof projectScopeSchema>;

export type ProjectActor = { account: string } | { credential: string };
export const registeredProjectSchema = z.strictObject({
  project: projectSchema,
  organization: operatorSchema,
  revision: z.int().positive(),
});
export type RegisteredProject = z.infer<typeof registeredProjectSchema>;
