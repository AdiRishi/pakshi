import { cloudflareToken } from "@repo/provision";
import { readDeployment, type Operation } from "@repo/recovery-kit";
import { loadBuild } from "@repo/site-build";

import { openLedger, verifyDeployment, type Target } from "./ledger.ts";
import { storageHost, verifiedStorage } from "./storage.ts";

export async function readStandalone(
  target: Target,
  operation: Operation,
  host = { cloudflareToken, ...storageHost },
) {
  using resources = new DisposableStack();
  const ledger = openLedger(resources, target, "existing");
  const { owner, releases, switching } = ledger.state;
  const current = releases.at(-1);
  if (!current || current.unconfirmed || switching || ledger.state.upgrading)
    throw new Error("Confirm the standalone deployment before inspecting or backing it up.");
  const { accountId, name } = target;
  const build = await loadBuild(current.buildId);
  const auth = { accountId, token: await host.cloudflareToken(accountId) };
  verifyDeployment(name, await host.activeDeployment(auth, name, owner), current);
  const { storage, runtimeVersion } = await verifiedStorage(auth, ledger, build.config, host);
  return await readDeployment(
    operation,
    { ...auth, ...storage },
    {
      host: "standalone",
      project: name,
      environment: "production",
      runtimeVersion,
      deployment: ledger.deployment,
    },
    build,
  );
}
