import { getDomain } from "tldts";
import { z } from "zod";

export const domainSchema = z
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
  );

/** Accepts a root domain and any name below one. */
export function normalizeDomain(raw: string) {
  const { data, success } = domainSchema.safeParse(raw);
  if (!success) throw new Error("Use a custom domain such as example.com or www.example.com.");
  return data;
}
