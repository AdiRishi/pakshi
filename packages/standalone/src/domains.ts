import { createDomainProvider, type DomainProvider, normalizeHostname } from "@repo/hostnames";
import { cloudflareToken } from "@repo/provision";
import { syncAuthOrigin, type CloudflareAuth } from "@repo/publish-worker";
import { loadBuild } from "@repo/site-build";

import { openLedger, verifyDeployment, type Target } from "./ledger.ts";
import { storageHost, verifiedStorage } from "./storage.ts";

type DomainCommand = Target & { hostname: string } & (
    | { action: "attach"; zoneId: string }
    | { action: "status" | "detach" }
  );

type Host = typeof storageHost & {
  cloudflareToken: typeof cloudflareToken;
  syncAuthOrigin: typeof syncAuthOrigin;
  createDomainProvider: (
    auth: CloudflareAuth,
  ) => Pick<DomainProvider, "attach" | "status" | "detach">;
};

export async function manageDomain(
  input: DomainCommand,
  host: Host = { cloudflareToken, ...storageHost, createDomainProvider, syncAuthOrigin },
) {
  const { accountId, name } = input;
  const hostname = normalizeHostname(input.hostname);
  using resources = new DisposableStack();
  const ledger = openLedger(resources, input, "existing");
  const { owner, switching, domain, releases } = ledger.state;
  const current = releases.at(-1);
  if (!current || current.unconfirmed || switching || ledger.state.upgrading)
    throw new Error("Confirm a standalone deployment before managing its domain.");
  if (
    domain &&
    (domain.hostname !== hostname || (input.action === "attach" && input.zoneId !== domain.zoneId))
  )
    throw new Error(`This site is already connected to ${domain.hostname}. Detach it first.`);
  const zoneId = input.action === "attach" ? input.zoneId : domain?.zoneId;
  if (!zoneId) throw new Error("This site has no connected domain.");

  const auth = { accountId, token: await host.cloudflareToken(accountId) };
  verifyDeployment(name, await host.activeDeployment(auth, name, owner), current);
  const provider = host.createDomainProvider(auth);
  const target = { kind: "worker" as const, hostname, service: name, zoneId };
  const providerId = domain?.providerId ?? (await provider.attach(target));
  if (!domain) ledger.save({ domain: { hostname, zoneId, providerId } });
  const sync = async (active: boolean) => {
    if (!ledger.state.runtime?.siteAuth) return;
    const build = await loadBuild(current.buildId);
    const { storage } = await verifiedStorage(auth, ledger, build.config, host);
    await host.syncAuthOrigin(auth, { databaseId: storage.databaseId, hostname, active });
  };
  if (input.action === "detach") {
    await sync(false);
    await provider.detach(target, providerId);
    ledger.save({ domain: null });
    return { hostname, status: "detached" };
  }
  const { active, ...details } = await provider.status(target, providerId);
  await sync(active);
  return { hostname, status: active ? "active" : "pending", ...details };
}
