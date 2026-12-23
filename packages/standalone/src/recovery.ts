import { cloudflareToken, installedStorage } from "@repo/provision";
import { activeDeployment, verifyRuntimeStorage } from "@repo/publish-worker";
import { readDeployment, type Operation } from "@repo/recovery-kit";
import { loadBuild } from "@repo/site-build";

import { openLedger, verifyDeployment, type Target } from "./ledger.ts";

export async function readStandalone(
  target: Target,
  operation: Operation,
  host = { cloudflareToken, installedStorage, activeDeployment, verifyRuntimeStorage },
) {
  using resources = new DisposableStack();
  const { state, stateDirectory } = openLedger(resources, target, "existing");
  const { runtime, owner, releases, database } = state;
  const current = releases.at(-1);
  if (!current || current.unconfirmed || state.switching || !runtime?.id || !database)
    throw new Error("Confirm the standalone deployment before inspecting or backing it up.");
  const { accountId, name } = target;
  const build = await loadBuild(current.buildId);
  const storage = await host.installedStorage(
    { ...target, stateDirectory },
    Boolean(build.config.media),
  );
  if (database.databaseId !== storage.databaseId)
    throw new Error("The deployment database differs from the provisioned database.");
  const auth = { accountId, token: await host.cloudflareToken(accountId) };
  const worker = name + "-runtime";
  verifyDeployment(name, await host.activeDeployment(auth, name, owner), current);
  verifyDeployment(worker, await host.activeDeployment(auth, worker, owner), {
    id: runtime.id,
    versionId: runtime.versionId,
  });
  const runtimeVersion = await host.verifyRuntimeStorage(auth, {
    name: worker,
    versionId: runtime.versionId,
    runId: runtime.runId,
    config: build.config,
    ...storage,
  });
  return await readDeployment(
    operation,
    { ...auth, ...storage },
    {
      host: "standalone",
      project: name,
      environment: "production",
      runtimeVersion,
      deployment: releases.length,
    },
    build,
  );
}
