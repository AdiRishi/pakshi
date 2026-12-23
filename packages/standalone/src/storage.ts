import { installedStorage } from "@repo/provision";
import { activeDeployment, verifyRuntimeStorage, type CloudflareAuth } from "@repo/publish-worker";
import type { ReleaseBuild } from "@repo/release-format";
import { loadBuild } from "@repo/site-build";

import { type openLedger, verifyDeployment } from "./ledger.ts";

export const storageHost = { installedStorage, activeDeployment, verifyRuntimeStorage };

export async function verifiedStorage(
  auth: CloudflareAuth,
  { stateDirectory, state }: ReturnType<typeof openLedger>,
  config: ReleaseBuild["config"],
  host: typeof storageHost,
) {
  const { name, accountId, runtime, database, owner } = state;
  if (!runtime?.id || !database) throw new Error("Confirm the standalone Runtime first.");
  const storage = await host.installedStorage({ name, accountId, stateDirectory }, config);
  if (database.databaseId !== storage.databaseId)
    throw new Error("The deployment database differs from the provisioned database.");
  const worker = name + "-runtime";
  verifyDeployment(worker, await host.activeDeployment(auth, worker, owner), {
    id: runtime.id,
    versionId: runtime.versionId,
  });
  const runtimeVersion = await host.verifyRuntimeStorage(auth, {
    name: worker,
    versionId: runtime.versionId,
    runId: runtime.runId,
    config: state.releases.at(-1)?.schema ? (await loadBuild(runtime.buildId)).config : config,
    ...storage,
  });
  return { storage, runtimeVersion };
}
