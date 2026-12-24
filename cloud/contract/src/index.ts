import { domainClaimSchema, routeSchema } from "@repo/domains";
import { z } from "zod";

export * from "./registry.ts";
export * from "./accounts.ts";
export * from "./deployments.ts";

export const domainStatusSchema = z.union([
  domainClaimSchema.extend({ state: z.literal("active") }),
  z.strictObject({ state: z.literal("detached"), generation: z.uuid() }),
  z.null(),
]);
export type DomainStatus = z.infer<typeof domainStatusSchema>;

export const currentSchema = z.object({
  hostname: z.hostname(),
  route: routeSchema.nullable(),
});

export type Current = z.infer<typeof currentSchema>;
