import { probe } from "@repo/deploy";
import { stageRuntimeUpgrade } from "@repo/publish-worker";
import { cloudflareSource, hasFormRetention } from "@repo/recovery-kit";
import { loadBuild } from "@repo/site-build";

import { openLedger } from "./ledger.ts";
import { runtimeSettings, type RuntimeOptions } from "./runtime.ts";
import { storageHost, verifiedStorage } from "./storage.ts";
import { connect, workerHost } from "./workers.ts";
import { selectWorkflows } from "./workflows.ts";

const upgradeHost = { ...workerHost, ...storageHost, stageRuntimeUpgrade };

export async function upgrade(options: RuntimeOptions, host = upgradeHost) {
  using resources = new DisposableStack();
  const ledger = openLedger(resources, options, "existing");
  const { name, database, runtime, releases, switching, upgrades } = ledger.state;
  if (ledger.state.upgrading?.bindingsOnly)
    throw new Error("Retry the interrupted site release before upgrading the Runtime.");
  const current = releases.at(-1);
  if (!current || current.unconfirmed || switching || !runtime?.id || !database)
    throw new Error("Confirm the standalone deployment before upgrading the Runtime.");

  const build = await loadBuild(current.buildId);
  const settings = runtimeSettings(options, build.config);
  const workers = await connect(ledger, host);
  await workers.verifyDatabase();
  const { auth, runtimeName, staff, headers } = workers;
  await workers.verify(name, current);
  const installed = await settings.verify(runtime, ledger.staffToken, () =>
    host.readRuntimeSource(auth, runtimeName, runtime.versionId),
  );
  if (installed.major !== options.runtimeMajor)
    throw new Error(
      `Cannot upgrade Pakshi major version ${installed.major} to ${options.runtimeMajor}.`,
    );

  let pending = ledger.state.upgrading;
  if (!pending) {
    await verifiedStorage(auth, ledger, build.config, host);
    if (build.config.forms && installed.sdk === "legacy") {
      const source = cloudflareSource({ ...auth, databaseId: database.databaseId }, host.fetch);
      if (!hasFormRetention(await source.moduleTables()))
        throw new Error(
          "This installation predates Forms retention. Install the retention tables and replay secret with a compatible intermediate release before upgrading.",
        );
    }
    await probe(host.fetch, new URL("/modules", staff), { headers });
    const versionId = await host.stageRuntimeUpgrade(auth, {
      name: runtimeName,
      project: name,
      versionId: runtime.versionId,
      source: await settings.assemble(),
      forms: Boolean(build.config.forms),
      hasContent: Boolean(build.config.content),
    });
    await workers.verify(name, current);
    await workers.verify(runtimeName, { id: runtime.id, versionId: runtime.versionId });
    pending = { versionId, id: null };
    ledger.save({ runtime: installed, upgrading: pending });
    await workers.activate(runtimeName, versionId, () => ledger.save({ upgrading: null }));
  }

  const live = await workers.confirmRuntime(runtime.runId, pending);
  if (installed.workflows)
    await selectWorkflows(host, workers, "verify", build, ledger.deployment + 1, live.versionId);
  const confirmed = await workers.confirm(build.id, runtime.runId, current, live);
  ledger.save({
    runtime: { ...installed, ...settings.identity(ledger.staffToken), ...live },
    upgrading: null,
    upgrades: (upgrades ?? 0) + 1,
  });
  return { ...confirmed, ...database, deployment: ledger.deployment };
}
