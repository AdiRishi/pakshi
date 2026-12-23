import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";

import type { createControl } from "@repo/cloud-client";
import { matchesDomain, operatorSchema, projectSchema, type Target } from "@repo/domains";
import {
  type DomainProvider,
  domainTargetSchema,
  normalizeHostname,
  ownershipRecord,
} from "@repo/hostnames";
import type { activeDeployment, CloudflareAuth } from "@repo/publish-worker";
import { z } from "zod";

interface Operator extends Target {
  owner: string;
  actor: string;
  canonical: string | undefined;
  installation: string;
  activationToken: string;
  auth: CloudflareAuth;
  api: Pick<ReturnType<typeof createControl>, "current" | "readDomain" | "setDomain">;
  provider: DomainProvider;
  activeDeployment: typeof activeDeployment;
  syncOrigin(change: {
    buildId: string;
    runtime: string;
    hostname: string;
    active: boolean;
  }): Promise<void>;
  db: DatabaseSync;
}

export function lockOperator(db: DatabaseSync) {
  // Keep the OS lock across checkpoints, including while waiting for Cloudflare.
  db.exec(`PRAGMA locking_mode=EXCLUSIVE;
    BEGIN EXCLUSIVE;
    CREATE TABLE IF NOT EXISTS domains (hostname TEXT PRIMARY KEY, state TEXT NOT NULL) STRICT;
    COMMIT;`);
}

const bindingSchema = z.strictObject({
  project: projectSchema,
  owner: operatorSchema,
  canonical: z.hostname(),
  accountId: z.string(),
  target: domainTargetSchema,
  primary: z.hostname().optional(),
  generation: z.uuid(),
  previousGeneration: z.uuid().optional(),
  providerId: z.string().min(1).optional(),
});
type Binding = z.infer<typeof bindingSchema>;

function command(args: string[]) {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      "zone-id": { type: "string" },
      cname: { type: "string" },
      primary: { type: "string" },
    },
  });
  const [action, raw] = positionals;
  if (positionals.length !== 2 || !raw)
    throw new Error("Choose attach, verify, status or detach followed by a hostname.");
  const hostname = normalizeHostname(raw);
  if (action === "attach") {
    const zoneId = values["zone-id"];
    if (!zoneId) throw new Error("Provide the Cloudflare --zone-id.");
    const primary = values.primary === undefined ? undefined : normalizeHostname(values.primary);
    const cname = values.cname === undefined ? undefined : normalizeHostname(values.cname);
    if (hostname === primary || hostname === cname)
      throw new Error("The primary and CNAME target must differ from the custom hostname.");
    return { action, hostname, zoneId, primary, cname } as const;
  }
  if (action !== "verify" && action !== "status" && action !== "detach")
    throw new Error("Choose attach, verify, status or detach.");
  if (Object.keys(values).length)
    throw new Error("Only attach takes --zone-id, --primary or --cname.");
  return { action, hostname } as const;
}

async function prepare(input: ReturnType<typeof command>, host: Operator) {
  const { hostname, action } = input;
  const { project, owner, auth, api, activationToken, db, installation } = host;
  const current = await api.current(project);
  const { route, hostname: canonical } = current;
  if (host.actor !== owner || current.role !== "owner" || current.owner !== owner)
    throw new Error("Only the configured project owner can manage a domain.");
  if (
    host.environment !== "production" ||
    current.environment !== "production" ||
    canonical !== host.canonical ||
    route?.hostname !== canonical ||
    route.environment !== "production" ||
    route.project !== project ||
    route.owner !== owner
  )
    throw new Error("Choose a deployed production site with matching ownership and hosting.");

  const service = installation + "-dispatch";
  const row = db.prepare("SELECT state FROM domains WHERE hostname=?").get(hostname);
  let binding = row ? bindingSchema.parse(JSON.parse(z.string().parse(row.state))) : undefined;
  if (
    binding &&
    (binding.accountId !== auth.accountId ||
      binding.target.service !== service ||
      binding.project !== project ||
      binding.owner !== owner ||
      binding.canonical !== canonical ||
      binding.target.hostname !== hostname ||
      (binding.target.kind === "saas" && binding.target.generation !== binding.generation))
  )
    throw new Error("The saved domain belongs to a different installation or project.");
  function save(value: Binding) {
    db.prepare("INSERT OR REPLACE INTO domains VALUES (?, ?)").run(hostname, JSON.stringify(value));
  }

  const claim = await api.readDomain(project, hostname, activationToken);
  if (
    claim?.state === "active" &&
    (claim.generation !== binding?.generation ||
      claim.providerId !== binding.providerId ||
      claim.primary?.hostname !== binding.primary ||
      !matchesDomain(claim, route) ||
      claim.hostname !== hostname)
  )
    throw new Error("This hostname has a different active claim. Check the operator state.");

  if (action === "attach") {
    const { zoneId, primary, cname } = input;
    if (!binding) {
      const generation = randomUUID();
      const target = domainTargetSchema.parse({
        hostname,
        zoneId,
        service,
        ...(cname ? { kind: "saas", generation, cname } : { kind: "worker" }),
      });
      if (primary) {
        const destination = await api.readDomain(project, primary, activationToken);
        if (
          destination?.state !== "active" ||
          destination.primary ||
          !matchesDomain(destination, route)
        )
          throw new Error("Choose an active primary hostname for this project.");
      }
      binding = {
        project,
        owner,
        canonical,
        accountId: auth.accountId,
        target,
        primary,
        generation,
        previousGeneration: claim?.generation,
      };
      save(binding);
    } else if (
      binding.target.zoneId !== zoneId ||
      binding.primary !== primary ||
      (binding.target.kind === "saas" ? binding.target.cname : undefined) !== cname
    ) {
      throw new Error("Detach the saved domain before changing its configuration.");
    }
  }
  if (!binding) throw new Error("No saved attachment for this domain.");
  const { generation, previousGeneration } = binding;
  const revoked = claim?.state === "detached" && claim.generation === generation;
  if (revoked && action !== "detach")
    throw new Error("Retry detach to finish removing the provider binding.");
  if (
    !revoked &&
    claim?.state !== "active" &&
    claim?.generation !== previousGeneration &&
    (action !== "detach" || binding.providerId)
  )
    throw new Error("The domain moved after this ownership challenge was issued.");

  return {
    binding,
    save,
    release: { buildId: route.installationBuild ?? route.buildId, runtime: route.runtime },
    routed: claim?.state === "active",
  };
}

export async function manageDomain(args: string[], host: Operator) {
  const input = command(args);
  const { hostname, action } = input;
  const { project, auth, api, provider, activationToken, db, installation } = host;
  const { binding, save, release, routed } = await prepare(input, host);
  const { target, generation, primary, previousGeneration } = binding;
  let { providerId } = binding;
  if (action === "detach") {
    if (providerId) {
      // Revoke the generation even if an activation timed out before writing its claim.
      await api.setDomain(
        project,
        { action: "detach", hostname, generation, providerId, previousGeneration },
        activationToken,
      );
      if (!primary) await host.syncOrigin({ ...release, hostname, active: false });
      await provider.detach(target, providerId);
    }
    db.prepare("DELETE FROM domains WHERE hostname=?").run(hostname);
    return { hostname, status: "detached" };
  }

  const challenge = {
    hostname,
    status: "ownership-required",
    records: [{ type: "TXT", ...ownershipRecord(hostname, generation) }],
  };
  if (action === "verify" && !routed) {
    if (!(await provider.verifyOwnership(hostname, generation))) return challenge;
    if (!(await host.activeDeployment(auth, target.service, installation)))
      throw new Error("The dispatcher is not deployed for this installation.");
    if (!providerId) {
      providerId = await provider.attach(target);
      save({ ...binding, providerId });
    }
  }
  if (!providerId) return challenge;
  const { active, ...details } = await provider.status(target, providerId);
  if (!active) {
    if (routed && !primary) await host.syncOrigin({ ...release, hostname, active });
    return { hostname, status: "pending", ...details };
  }
  if (!routed) {
    if (action !== "verify") return { hostname, status: "verification-required", ...details };
    if (!(await provider.verifyOwnership(hostname, generation))) return challenge;
    await api.setDomain(
      project,
      {
        action: "activate",
        hostname,
        generation,
        providerId,
        primary,
        previousGeneration,
      },
      activationToken,
    );
  }
  if (!primary) await host.syncOrigin({ ...release, hostname, active });
  return { hostname, primary, status: "active", ...details };
}
