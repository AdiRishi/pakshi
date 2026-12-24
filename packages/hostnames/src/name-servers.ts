import { resolve4, resolveCname, resolveNs, Resolver } from "node:dns/promises";

/**
 * Asks a zone's own name servers. A shared resolver can remember for half an hour that a name does
 * not exist, also when it exists by now.
 */
async function resolverOf(servers: readonly string[]) {
  const found = await Promise.all(servers.map((server) => resolve4(server).catch(() => [])));
  const addresses = found.flat();
  if (!addresses.length)
    throw new Error(`None of these name servers can be reached: ${servers.join(", ")}.`);
  const resolver = new Resolver({ timeout: 2000, tries: 1 });
  resolver.setServers(addresses);
  return resolver;
}

async function findServers(hostname: string) {
  const labels = hostname.split(".");
  while (labels.length > 1) {
    const name = labels.join(".");
    // For an alias, the answer would name the servers of what it points at.
    const alias = await resolveCname(name).catch(() => []);
    const servers = alias.length ? [] : await resolveNs(name).catch(() => []);
    if (servers.length) return servers;
    labels.shift();
  }
  throw new Error(`${hostname} has no name servers. Check that the domain is registered.`);
}

export async function isPublished(hostname: string, servers?: readonly string[]) {
  const resolver = await resolverOf(servers ?? (await findServers(hostname)));
  // These servers don't look up where an alias in another zone leads.
  const found = await Promise.all([
    resolver.resolve4(hostname).catch(() => []),
    resolver.resolveCname(hostname).catch(() => []),
  ]);
  return found.flat().length > 0;
}

export async function hasText(name: string, value: string) {
  const resolver = await resolverOf(await findServers(name));
  const values = await resolver.resolveTxt(name).catch(() => []);
  return values.some((parts) => parts.join("") === value);
}
