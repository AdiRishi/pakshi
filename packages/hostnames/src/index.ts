import { resolveTxt, resolveCname } from "node:dns/promises";

import { z } from "zod";

import { cloudflare, missingBinding, type CloudflareAuth } from "./cloudflare.ts";
import { bindingId, type DomainTarget, type DomainStatus, domainTargetSchema } from "./contract.ts";
import { ownershipRecord } from "./normalize.ts";

export { workerDomains } from "./cloudflare.ts";
export { normalizeDomain, normalizeHostname, ownershipRecord } from "./normalize.ts";
export { type DomainTarget, type DomainStatus, domainTargetSchema } from "./contract.ts";

interface ProviderOptions {
  send?: typeof fetch;
  resolveTxt?: typeof resolveTxt;
  resolveCname?: typeof resolveCname;
}

function missingDns(cause: unknown): never[] {
  if (
    cause instanceof Error &&
    "code" in cause &&
    (cause.code === "ENODATA" || cause.code === "ENOTFOUND")
  ) {
    return [];
  }
  throw cause;
}

const identity = z.object({ id: bindingId, hostname: z.string() });
const workerBinding = identity.extend({
  service: z.string(),
  environment: z.string().default("production"),
  zone_id: z.string(),
  enabled: z.boolean().optional(),
  previews_enabled: z.boolean().optional(),
  cert_id: z.string().nullish(),
});
const saasBinding = identity.extend({
  status: z.string(),
  ownership_verification: z
    .object({ type: z.string(), name: z.string(), value: z.string() })
    .nullish(),
  ssl: z.object({
    status: z.string(),
    validation_records: z
      .array(z.object({ txt_name: z.string().optional(), txt_value: z.string().optional() }))
      .nullish(),
  }),
});

function verifyBinding(
  target: DomainTarget,
  resource: z.infer<typeof identity> | z.infer<typeof workerBinding>,
  id?: string,
) {
  if (resource.hostname !== target.hostname || (id !== undefined && resource.id !== id)) {
    throw new Error("Cloudflare returned a different hostname or binding ID.");
  }
  if (target.kind === "worker") {
    if (
      !("service" in resource) ||
      resource.service !== target.service ||
      resource.zone_id !== target.zoneId ||
      resource.environment !== "production" ||
      resource.previews_enabled
    ) {
      throw new Error("The hostname is bound to a different Worker, environment or zone.");
    }
  }
  return resource.id;
}

function records(
  target: Extract<DomainTarget, { kind: "saas" }>,
  binding: z.infer<typeof saasBinding>,
) {
  const result = [
    { type: "CNAME", name: target.hostname, value: target.cname },
    { type: "TXT", ...ownershipRecord(target.hostname, target.generation) },
  ];
  const ownership = binding.ownership_verification;
  if (ownership?.type.toLowerCase() === "txt") result.push({ ...ownership, type: "TXT" });
  for (const record of binding.ssl.validation_records ?? []) {
    if (record.txt_name && record.txt_value)
      result.push({ type: "TXT", name: record.txt_name, value: record.txt_value });
  }
  return result;
}

export function createDomainProvider(auth: CloudflareAuth, options: ProviderOptions = {}) {
  const { workers, request, checkZone } = cloudflare(auth, options.send ?? fetch);
  const txt = options.resolveTxt ?? resolveTxt;
  const cname = options.resolveCname ?? resolveCname;

  async function verifyOwnership(hostname: string, generation: string) {
    const record = ownershipRecord(hostname, generation);
    const values = await txt(record.name).catch(missingDns);
    return values.some((parts) => parts.join("") === record.value);
  }

  async function cnameTargets(hostname: string) {
    const aliases = await cname(hostname).catch(missingDns);
    return aliases.map((alias) => alias.toLowerCase().replace(/\.$/, ""));
  }

  function endpoint(target: DomainTarget) {
    return target.kind === "worker" ? workers : `/zones/${target.zoneId}/custom_hostnames`;
  }

  async function checkOrigin(target: Extract<DomainTarget, { kind: "saas" }>) {
    const path = `/zones/${target.zoneId}`;
    const origin = z
      .object({ status: z.literal("active"), origin: z.hostname() })
      .parse(await request(`${path}/custom_hostnames/fallback_origin`));
    const destinations = z
      .array(
        z.object({
          name: z.string(),
          type: z.string(),
          content: z.string(),
          proxied: z.boolean().optional(),
        }),
      )
      .parse(await request(`${path}/dns_records?name=${target.cname}`));
    if (
      !destinations.some(
        (r) =>
          r.name === target.cname &&
          r.proxied &&
          ((r.name === origin.origin && ["A", "AAAA", "CNAME"].includes(r.type)) ||
            (r.type === "CNAME" && r.content === origin.origin)),
      )
    )
      throw new Error("The SaaS CNAME target must be proxied to the active fallback origin.");
  }

  async function requireVacant(path: string) {
    const entries = z.array(z.unknown()).parse(await request(path));
    if (entries.length)
      throw new Error("An existing Cloudflare binding or DNS record conflicts with this hostname.");
  }

  async function attach(input: DomainTarget): Promise<string> {
    const target = domainTargetSchema.parse(input);
    const zone = await checkZone(target);
    const { hostname } = target;
    const path = endpoint(target);
    await requireVacant(`${path}?hostname=${hostname}`);
    if (target.kind === "worker") {
      const dns = `/zones/${target.zoneId}/dns_records?name=`;
      await requireVacant(dns + hostname);
      const labels = hostname.split(".");
      while (labels.join(".") !== zone) {
        labels.shift();
        await requireVacant(`${dns}*.${labels.join(".")}`);
      }
      const response = await request(path, {
        method: "PUT",
        body: {
          hostname,
          service: target.service,
          zone_id: target.zoneId,
          environment: "production",
          enabled: true,
          previews_enabled: false,
        },
      });
      return verifyBinding(target, workerBinding.parse(response));
    }
    await checkOrigin(target);
    const aliases = await cnameTargets(hostname);
    if (aliases.some((alias) => alias !== target.cname))
      throw new Error("A CNAME already points this hostname to another service.");
    if (!(await verifyOwnership(hostname, target.generation)))
      throw new Error("Publish the current Pakshi TXT record before attaching this hostname.");
    const response = await request(path, {
      method: "POST",
      body: { hostname, ssl: { method: "txt", type: "dv" } },
    });
    return verifyBinding(target, identity.parse(response));
  }

  async function status(input: DomainTarget, id: string): Promise<DomainStatus> {
    const target = domainTargetSchema.parse(input);
    await checkZone(target);
    const data = await request(`${endpoint(target)}/${bindingId.parse(id)}`);
    if (target.kind === "worker") {
      const worker = workerBinding.parse(data);
      verifyBinding(target, worker, id);
      return {
        active: worker.enabled !== false && Boolean(worker.cert_id),
        hostnameStatus: worker.enabled === false ? "disabled" : "active",
        certificateStatus: worker.cert_id ? "active" : "pending",
        records: [],
      };
    }
    await checkOrigin(target);
    const saas = saasBinding.parse(data);
    verifyBinding(target, saas, id);
    const aliases = await cnameTargets(target.hostname);
    const routed = aliases.length === 1 && aliases[0] === target.cname;
    const owned = await verifyOwnership(target.hostname, target.generation);
    return {
      active: owned && routed && saas.status === "active" && saas.ssl.status === "active",
      hostnameStatus: !owned ? "pending_txt" : !routed ? "pending_cname" : saas.status,
      certificateStatus: saas.ssl.status,
      records: records(target, saas),
    };
  }

  async function detach(input: DomainTarget, id: string): Promise<void> {
    const target = domainTargetSchema.parse(input);
    await checkZone(target, true);
    const path = `${endpoint(target)}/${bindingId.parse(id)}`;
    const data = await request(path, { allowMissing: true });
    if (data === missingBinding) return;
    verifyBinding(target, (target.kind === "worker" ? workerBinding : identity).parse(data), id);
    await request(path, { method: "DELETE", allowMissing: true });
  }

  return { verifyOwnership, attach, status, detach };
}

export type DomainProvider = ReturnType<typeof createDomainProvider>;
