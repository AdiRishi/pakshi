import { routeSchema } from "@repo/domains";
import { z } from "zod";

export * from "./registry.ts";
export * from "./accounts.ts";
export * from "./deployments.ts";
export * from "./operations.ts";

export const currentSchema = z.object({
  hostname: z.hostname(),
  route: routeSchema.nullable(),
});

export type Current = z.infer<typeof currentSchema>;
