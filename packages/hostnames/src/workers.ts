import { z } from "zod";

import { cloudflare, type CloudflareAuth } from "./api.ts";
import { isPublished } from "./name-servers.ts";

const names = z.array(z.object({ name: z.string(), type: z.string() }));
const bindings = z.array(z.object({ id: z.string(), hostname: z.string(), service: z.string() }));

/** The hostnames of a Worker in the same account, however they were attached. */
export function workerDomains(auth: CloudflareAuth, service: string, send: typeof fetch = fetch) {
  const { request, findZone } = cloudflare(auth, send);
  const workers = `/accounts/${auth.accountId}/workers/domains`;

  async function find(hostname: string) {
    const found = bindings.parse(await request(`${workers}?hostname=${hostname}`));
    return found.find((binding) => binding.hostname === hostname);
  }

  /** Fails if Cloudflare could not attach the hostname to this Worker. */
  async function checkFree(hostname: string) {
    const found = await findZone(hostname);
    if (found.status !== "active") throw new Error(`Activate the zone ${found.name} first.`);
    const records = names.parse(await request(`/zones/${found.id}/dns_records?name=${hostname}`));
    const conflict = records.find(({ type }) => ["A", "AAAA", "CNAME"].includes(type));
    if (conflict)
      throw new Error(`Delete the ${conflict.type} record for ${hostname} before attaching it.`);
    return found.id;
  }

  return {
    list: async () => {
      const attached = bindings.parse(await request(`${workers}?service=${service}`));
      return attached.map(({ hostname }) => hostname).sort();
    },
    attach: async (hostname: string): Promise<undefined> => {
      const owner = await find(hostname);
      if (owner?.service === service) return;
      if (owner) throw new Error(`Worker ${owner.service} already uses ${hostname}.`);
      const zoneId = await checkFree(hostname);
      await request(workers, {
        method: "PUT",
        body: { hostname, service, zone_id: zoneId, environment: "production" },
      });
    },
    published: async (hostname: string) => {
      const { name_servers: servers } = await findZone(hostname);
      return !servers?.length || isPublished(hostname, servers);
    },
    detach: async (hostname: string) => {
      const owner = await find(hostname);
      if (owner?.service !== service) return;
      await request(`${workers}/${owner.id}`, { method: "DELETE" });
    },
  };
}
