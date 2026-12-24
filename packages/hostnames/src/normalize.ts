import { getDomain, getSubdomain } from "tldts";
import { z } from "zod";

const domainSchema = z
  .string()
  .regex(/^[a-zA-Z0-9.-]+$/)
  .transform((value) => value.toLowerCase().replace(/\.$/, ""))
  .pipe(z.hostname().max(253 - "_pakshi.".length))
  .refine(
    (host) =>
      !host.endsWith(".") &&
      !/\.\d+$/.test(host) &&
      !/(^|\.)(workers|pages)\.dev$/.test(host) &&
      Boolean(getDomain(host, { allowPrivateDomains: true, extractHostname: false })),
    "Use a custom domain such as example.com.",
  );

export const hostnameSchema = domainSchema.refine(
  (host) => Boolean(getSubdomain(host, { allowPrivateDomains: true, extractHostname: false })),
  "Use a custom subdomain such as www.example.com.",
);

/** Accepts a root domain, which a Workers custom domain supports. */
export function normalizeDomain(raw: string) {
  const { data, success } = domainSchema.safeParse(raw);
  if (!success) throw new Error("Use a custom domain such as example.com or www.example.com.");
  return data;
}

export function normalizeHostname(raw: string) {
  return hostnameSchema.parse(raw);
}

export function ownershipRecord(hostname: string, generation: string) {
  return {
    name: `_pakshi.${normalizeHostname(hostname)}`,
    value: `pakshi=${z.uuid().parse(generation)}`,
  };
}
