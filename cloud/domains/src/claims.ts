import type { R2Bucket } from "@cloudflare/workers-types";

import { projectSchema } from "./routes.ts";

export { domainSchema as customHostnameSchema } from "@repo/hostnames/normalize";

const domainKey = (hostname: string) => "domains/" + hostname;

/** The project that a customer's own domain shows. */
export async function readDomain(bucket: R2Bucket, hostname: string) {
  const saved = await bucket.get(domainKey(hostname));
  return saved && projectSchema.parse(await saved.text());
}

/** The Cloud database decides whose a domain is. This copy is for the dispatcher. */
export async function publishDomain(bucket: R2Bucket, hostname: string, project: string | null) {
  if (project === null) await bucket.delete(domainKey(hostname));
  else await bucket.put(domainKey(hostname), project);
}
