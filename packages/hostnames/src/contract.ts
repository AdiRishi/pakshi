import { z } from "zod";

import { hostnameSchema } from "./normalize.ts";

export const cloudflareId = z.string().regex(/^[0-9a-f]{32}$/);
export const bindingId = z.union([cloudflareId, z.string().regex(/^[0-9a-f]{40}$/u), z.uuid()]);

const target = z.strictObject({
  hostname: hostnameSchema,
  zoneId: cloudflareId,
  service: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/),
});

export const domainTargetSchema = z.discriminatedUnion("kind", [
  target.extend({ kind: z.literal("worker") }),
  target.extend({ kind: z.literal("saas"), cname: hostnameSchema, generation: z.uuid() }),
]);
export type DomainTarget = z.infer<typeof domainTargetSchema>;

export const domainStatusSchema = z.strictObject({
  active: z.boolean(),
  hostnameStatus: z.string(),
  certificateStatus: z.string(),
  records: z.array(z.strictObject({ type: z.string(), name: z.string(), value: z.string() })),
});
export type DomainStatus = z.infer<typeof domainStatusSchema>;
