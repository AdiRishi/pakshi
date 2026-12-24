import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";

import { normalizeDomain, type DnsRecord } from "@repo/hostnames";
import * as Effect from "effect/Effect";

import { originOf, syncAddresses } from "./addresses.ts";
import { attempt, DeploymentError } from "./attempt.ts";
import type { Host, OpenHost } from "./host.ts";
import { openLive } from "./live.ts";
import { askSite } from "./release.ts";
import { run } from "./session.ts";
import type { Target } from "./target.ts";

/** A host whose sites can have hostnames of their own. */
export interface HostnameHost extends Host {
  readonly hostnames: {
    list(): Promise<readonly string[]>;
    /**
     * Adds a hostname beside the others. Repeating it finishes one that was interrupted. If the
     * owner of the hostname has to set its DNS records, the answer has them, and says whether the
     * host needs them before it goes on.
     */
    attach(
      hostname: string,
    ): Promise<{ readonly records: readonly DnsRecord[]; readonly waiting: boolean } | undefined>;
    /** Whether the hostname's own name servers know it. */
    published(hostname: string): Promise<boolean>;
    detach(hostname: string): Promise<void>;
  };
}

const openHostnames = Effect.fnUntraced(function* (
  target: Target,
  openHost: OpenHost<HostnameHost>,
) {
  const { host, hold, installed } = yield* openLive(target, openHost);
  const query = host.query(installed.databaseId);
  return { host, sync: (main?: string) => attempt(() => syncAddresses(host, query, hold, main)) };
});

/**
 * Whether visitors of a hostname get this site. A new one needs a DNS record and a certificate
 * first, and until then it can still show what the owner had there before.
 */
async function answers({ hostnames, site }: HostnameHost, hostname: string, seconds: number) {
  const reach = async () => {
    const [ours, theirs] = await Promise.all([askSite(site), askSite(originOf(hostname))]);
    return ours !== undefined && isDeepStrictEqual(ours, theirs);
  };
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    if ((await hostnames.published(hostname)) && (await reach())) return true;
    await sleep(1000);
  }
  // A network that blocks other name servers can still reach the site.
  return reach();
}

export function addresses(target: Target, openHost: OpenHost<HostnameHost>) {
  return run(
    Effect.gen(function* () {
      const { sync } = yield* openHostnames(target, openHost);
      return yield* sync();
    }),
  );
}

/** Adds a hostname beside the others. The first one becomes the main one once it answers. */
export function attachHostname(
  { hostname: given, ...target }: Target & { hostname: string },
  openHost: OpenHost<HostnameHost>,
) {
  const hostname = normalizeDomain(given);
  return run(
    Effect.gen(function* () {
      const { host, sync } = yield* openHostnames(target, openHost);
      const dns = yield* attempt(() => host.hostnames.attach(hostname));
      const current = yield* sync();
      if (dns?.waiting || !(yield* attempt(() => answers(host, hostname, 60))))
        return { ...current, pending: hostname, ...(dns && { records: dns.records }) };
      return current.main === host.site ? yield* sync(originOf(hostname)) : current;
    }),
  );
}

/** Chooses where payments return to and what links in email show. */
export function chooseMainHostname(
  { hostname: given, ...target }: Target & { hostname: string },
  openHost: OpenHost<HostnameHost>,
) {
  return run(
    Effect.gen(function* () {
      const { host, sync } = yield* openHostnames(target, openHost);
      const chosen =
        given === new URL(host.site).host ? host.site : originOf(normalizeDomain(given));
      const { main, others } = yield* sync();
      if (chosen !== main && !others.includes(chosen))
        return yield* new DeploymentError({ message: `Attach ${given} to this site first.` });
      if (chosen !== host.site && !(yield* attempt(() => answers(host, given, 0))))
        return yield* new DeploymentError({
          message: `${given} does not show this site yet. Check its DNS records, wait for its certificate and try again.`,
        });
      return yield* sync(chosen);
    }),
  );
}

export function detachHostname(
  { hostname: given, ...target }: Target & { hostname: string },
  openHost: OpenHost<HostnameHost>,
) {
  const hostname = normalizeDomain(given);
  return run(
    Effect.gen(function* () {
      const { host, sync } = yield* openHostnames(target, openHost);
      const { main, others } = yield* sync();
      if (main === originOf(hostname))
        return yield* new DeploymentError({
          message: `${hostname} is the main address of ${target.name}. Choose another first with pakshi domain main. You can choose: ${others.map((origin) => new URL(origin).host).join(", ")}.`,
        });
      if (!others.includes(originOf(hostname)))
        return yield* new DeploymentError({ message: `${hostname} is not attached to this site.` });
      yield* attempt(() => host.hostnames.detach(hostname));
      return yield* sync();
    }),
  );
}
