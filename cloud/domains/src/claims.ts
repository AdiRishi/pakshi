import type { R2Bucket } from "@cloudflare/workers-types";
import { hostnameSchema as customHostnameSchema } from "@repo/hostnames/normalize";
import { z } from "zod";

import { projectSchema } from "./routes.ts";

export { customHostnameSchema };

const resource = {
  hostname: customHostnameSchema,
  generation: z.uuid(),
  providerId: z.string().min(1).max(128),
};

export const domainChangeSchema = z.discriminatedUnion("action", [
  z.strictObject({
    ...resource,
    action: z.literal("activate"),
    primary: customHostnameSchema.optional(),
    previousGeneration: z.uuid().optional(),
  }),
  z.strictObject({
    ...resource,
    action: z.literal("detach"),
    previousGeneration: z.uuid().optional(),
  }),
]);
export type DomainChange = z.infer<typeof domainChangeSchema>;

export const domainClaimSchema = z.strictObject({
  ...resource,
  project: projectSchema,
  primary: z.strictObject({ hostname: customHostnameSchema, generation: z.uuid() }).optional(),
  state: z.enum(["active", "detached"]),
});
export type DomainClaim = z.infer<typeof domainClaimSchema>;

// One conditional write keeps the primary, its aliases and detached generations atomic.
const key = "domains/claims.json";
const registrySchema = z.strictObject({
  version: z.literal(1),
  claims: z.array(domainClaimSchema),
});

async function registry(bucket: R2Bucket) {
  const object = await bucket.get(key);
  const claims = new Map<string, DomainClaim>();
  if (object) {
    const saved = registrySchema.parse(await object.json());
    for (const claim of saved.claims) {
      if (claims.has(claim.hostname)) throw new Error("Duplicate domain claim");
      claims.set(claim.hostname, claim);
    }
  }
  return { claims, etag: object?.etag };
}

export async function readDomain(bucket: R2Bucket, hostname: string) {
  const { claims } = await registry(bucket);
  const claim = claims.get(hostname);
  if (claim?.state === "active" && claim.primary) {
    const target = claims.get(claim.primary.hostname);
    if (
      !target ||
      target.state !== "active" ||
      target.primary ||
      target.generation !== claim.primary.generation ||
      target.project !== claim.project
    ) {
      throw new Error("Invalid domain alias");
    }
  }
  return claim ?? null;
}

/** The addresses that serve this project's pages. An alias only redirects to one of them. */
export async function servedDomains(bucket: R2Bucket, project: string) {
  const { claims } = await registry(bucket);
  return [...claims.values()]
    .filter((claim) => claim.state === "active" && !claim.primary && claim.project === project)
    .map(({ hostname }) => hostname);
}

export async function setDomain(bucket: R2Bucket, project: string, change: DomainChange) {
  const { claims, etag } = await registry(bucket);
  const { hostname, generation, providerId } = change;
  const current = claims.get(hostname);
  let next: DomainClaim;

  if (current && (current.state === "active" || current.generation === generation)) {
    if (
      current.project !== project ||
      current.generation !== generation ||
      current.providerId !== providerId
    )
      return null;
    if (change.action === "activate") {
      return current.state === "active" && current.primary?.hostname === change.primary
        ? current
        : null;
    }
    if (current.state === "detached") return current;
    for (const claim of claims.values()) {
      if (claim.state === "active" && claim.primary?.hostname === hostname) return null;
    }
    next = { ...current, state: "detached" };
  } else {
    if (current?.generation !== change.previousGeneration) return null;
    next = {
      hostname,
      generation,
      providerId,
      project,
      state: change.action === "activate" ? "active" : "detached",
    };
    if (change.action === "activate" && change.primary) {
      const target = claims.get(change.primary);
      if (!target || target.state !== "active" || target.primary || target.project !== project)
        return null;
      next.primary = { hostname: target.hostname, generation: target.generation };
    } else if (change.action === "activate") {
      for (const claim of claims.values()) {
        if (claim.state === "active" && !claim.primary && claim.project === project) return null;
      }
    }
  }
  claims.set(hostname, next);
  const saved = await bucket.put(
    key,
    JSON.stringify({ version: 1, claims: [...claims.values()] }),
    {
      onlyIf: etag ? { etagMatches: etag } : new Headers({ "If-None-Match": "*" }),
    },
  );
  return saved ? next : null;
}
