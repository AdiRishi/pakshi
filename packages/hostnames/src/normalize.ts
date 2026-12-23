import { getSubdomain } from "tldts";
import { z } from "zod";

export const hostnameSchema = z
  .string()
  .regex(/^[a-zA-Z0-9.-]+$/)
  .transform((value) => value.toLowerCase().replace(/\.$/, ""))
  .pipe(z.hostname().max(253 - "_pakshi.".length))
  .refine(
    (host) =>
      !host.endsWith(".") &&
      !/\.\d+$/.test(host) &&
      !/(^|\.)(workers|pages)\.dev$/.test(host) &&
      Boolean(getSubdomain(host, { allowPrivateDomains: true, extractHostname: false })),
    "Use a custom subdomain such as www.example.com.",
  );

export function normalizeHostname(raw: string) {
  return hostnameSchema.parse(raw);
}

export function ownershipRecord(hostname: string, generation: string) {
  return {
    name: `_pakshi.${normalizeHostname(hostname)}`,
    value: `pakshi=${z.uuid().parse(generation)}`,
  };
}
