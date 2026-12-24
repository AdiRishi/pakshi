import { resolve4, resolveNs, Resolver } from "node:dns/promises";

/**
 * Asks a zone's own name servers. A shared resolver can remember for half an hour that a name does
 * not exist, also when it exists by now.
 */
async function resolverOf(servers: readonly string[]) {
  const addresses = await Promise.all(servers.map((server) => resolve4(server)));
  const resolver = new Resolver({ timeout: 2000, tries: 1 });
  resolver.setServers(addresses.flat());
  return resolver;
}

async function findServers(hostname: string) {
  const labels = hostname.split(".");
  while (labels.length > 1) {
    const servers = await resolveNs(labels.join(".")).catch(() => []);
    if (servers.length) return servers;
    labels.shift();
  }
  throw new Error(`${hostname} has no name servers. Check that the domain is registered.`);
}

export async function isPublished(hostname: string, servers?: readonly string[]) {
  const resolver = await resolverOf(servers ?? (await findServers(hostname)));
  return resolver.resolve4(hostname).then(
    () => true,
    () => false,
  );
}

export async function hasText(name: string, value: string) {
  const resolver = await resolverOf(await findServers(name));
  const values = await resolver.resolveTxt(name).catch(() => []);
  return values.some((parts) => parts.join("") === value);
}
