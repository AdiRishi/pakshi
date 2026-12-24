import { z } from "zod";

import { cloudflare, type CloudflareAuth } from "./api.ts";
import { hasText, isPublished } from "./name-servers.ts";

export interface DnsRecord {
  readonly type: "CNAME" | "TXT";
  readonly name: string;
  readonly value: string;
}

const customHostnames = z.array(
  z.object({
    id: z.string(),
    hostname: z.string(),
    status: z.string().optional(),
    ssl: z.object({ status: z.string().optional() }).nullish(),
  }),
);
const ssl = { method: "http", type: "dv" };

/**
 * Hostnames in other people's zones. Cloudflare for SaaS takes them into the zone of `site`, where
 * one route sends every request to a Worker.
 */
export function customerDomains(
  auth: CloudflareAuth,
  options: {
    /** The site's own address, which the hostname has to point at. */
    readonly site: string;
    /** What only somebody who may change this site can know about the hostname. */
    readonly proof: (hostname: string) => string;
    /** Reserves the hostname for this site. Fails if another one has it. */
    readonly claim: (hostname: string) => Promise<void>;
    readonly release: (hostname: string) => Promise<void>;
    readonly send?: typeof fetch;
    readonly dns?: { hasText: typeof hasText; isPublished: typeof isPublished };
  },
) {
  const { site, proof, claim, release, send = fetch, dns = { hasText, isPublished } } = options;
  const { request, findZone } = cloudflare(auth, send);

  async function find(hostname: string) {
    const path = `/zones/${(await findZone(site)).id}/custom_hostnames`;
    const found = customHostnames.parse(await request(`${path}?hostname.exact=${hostname}`));
    return { path, current: found[0] };
  }

  return {
    published: (hostname: string) => dns.isPublished(hostname),
    async attach(hostname: string) {
      const text = {
        type: "TXT",
        name: `_pakshi.${hostname}`,
        value: `pakshi=${proof(hostname)}`,
      } as const;
      const records: DnsRecord[] = [{ type: "CNAME", name: hostname, value: site }, text];
      // A CNAME can still point here from an earlier project, so it proves nothing about this one.
      if (!(await dns.hasText(text.name, text.value))) return { records, waiting: true };
      await claim(hostname);
      const { path, current } = await find(hostname);
      if (!current) await request(path, { method: "POST", body: { hostname, ssl } });
      // Cloudflare checks a waiting hostname less and less often. The same settings again make it
      // start over.
      else if (current.status !== "active" || current.ssl?.status !== "active")
        await request(`${path}/${current.id}`, { method: "PATCH", body: { ssl } });
      return { records, waiting: false };
    },
    async detach(hostname: string) {
      const { path, current } = await find(hostname);
      if (current) await request(`${path}/${current.id}`, { method: "DELETE" });
      // Until now, no other site could take it and meet the old connection.
      await release(hostname);
    },
  };
}
