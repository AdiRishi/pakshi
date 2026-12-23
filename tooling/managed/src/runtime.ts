import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { installedStorage, provisionBuckets, provisionDatabase } from "@repo/provision";
import { runtimeSecrets } from "@repo/provision/runtime-secrets";
import {
  checkProviders,
  CloudflareError,
  managedDeployment,
  publishRuntime,
  runtimeFingerprint,
  verifyManagedProviders,
  type CloudflareAuth,
} from "@repo/publish-worker";
import { deploymentRuntime } from "@repo/runtime-assembly";
import { z } from "zod";

import { bundle } from "./host.ts";

interface Installation {
  auth: CloudflareAuth;
  db: DatabaseSync;
  storage: Parameters<typeof provisionDatabase>[0];
  credentials: string;
  routed: boolean;
  confirm: string | undefined;
  notSent: string | undefined;
  runtime: Pick<
    Parameters<typeof publishRuntime>[1],
    "name" | "namespace" | "runId" | "staffToken" | "config" | "siteOrigin" | "mode"
  >;
}

const changed =
  "The managed Runtime provider settings have changed. Restore the original settings before publishing.";
const replaced =
  "The managed Runtime deployment has changed. Check the installed Worker and the operator state before publishing.";

export async function prepareRuntime({
  auth,
  db,
  storage,
  credentials,
  routed,
  confirm,
  notSent,
  runtime,
}: Installation) {
  const { name, namespace, runId, staffToken, config } = runtime;
  const {
    PAKSHI_EMAIL_FROM: from,
    PAKSHI_EMAIL_TO: to,
    PAKSHI_EMAIL_DESTINATION: destination,
  } = process.env;
  const providers = checkProviders({
    mode: runtime.mode,
    config,
    ...(from && to && destination && { email: { from, to, destination } }),
    authEmailFrom: process.env.PAKSHI_AUTH_EMAIL_FROM,
    webhook: {
      destination: process.env.PAKSHI_WEBHOOK_DESTINATION,
      url: process.env.PAKSHI_WEBHOOK_URL,
      secret: process.env.PAKSHI_WEBHOOK_SECRET,
    },
  });
  const fingerprint = runtimeFingerprint({ ...providers, staffToken });
  db.exec(`CREATE TABLE IF NOT EXISTS runtimes (
    run_id TEXT PRIMARY KEY, account TEXT NOT NULL, namespace TEXT NOT NULL,
    fingerprint TEXT NOT NULL, deployment TEXT, legacy INTEGER NOT NULL, pending TEXT
  ) STRICT`);
  const saved = db.prepare("SELECT * FROM runtimes WHERE run_id = ?").get(runId);
  if (saved && (saved.account !== auth.accountId || saved.namespace !== namespace))
    throw new Error(replaced);
  if (saved && saved.fingerprint !== fingerprint) throw new Error(changed);
  function record(id: string | null, legacy: boolean) {
    db.prepare("INSERT OR REPLACE INTO runtimes VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      runId,
      auth.accountId,
      namespace,
      fingerprint,
      id,
      Number(legacy),
      id ? null : randomUUID(),
    );
  }
  const target = { name, namespace };
  const deployment = await managedDeployment(auth, target).catch((error) => {
    if (
      !routed &&
      !saved?.deployment &&
      error instanceof CloudflareError &&
      error.status === 404 &&
      error.codes.includes(10007)
    )
      return;
    throw error;
  });
  if ((!deployment && routed) || (saved?.deployment && saved.deployment !== deployment))
    throw new Error(replaced);
  if (confirm !== undefined && deployment !== confirm)
    throw new Error("Confirm only the exact deployment of the existing Runtime.");

  if (notSent && (deployment || saved?.pending !== notSent))
    throw new Error("The confirmation must match the pending upload.");
  if (!deployment && saved && !notSent)
    throw new Error(
      `The Runtime upload is unresolved. Only if the request never left the host, repeat publish with --confirm-not-sent ${z.uuidv4().parse(saved.pending)}.`,
    );

  async function checkInstallation(id: string, allowLegacy: boolean) {
    const expected = { ...runtime, ...providers, ...(await installedStorage(storage, config)) };
    const installed = await verifyManagedProviders(auth, expected);
    if (installed !== fingerprint && (installed !== undefined || !allowLegacy))
      throw new Error(changed);
    if (
      deployment &&
      !saved?.deployment &&
      !confirm &&
      (providers.email || providers.authEmailFrom || providers.webhook)
    ) {
      throw new Error(
        `Verify the original provider settings as the owner and repeat publish with --confirm-existing-runtime ${id}.`,
      );
    }
    async function verifyDeployment() {
      if ((await managedDeployment(auth, target)) !== id) throw new Error(replaced);
    }
    if (!saved?.deployment) {
      await verifyDeployment();
      if (deployment) record(id, installed === undefined);
    }
    return async function verify() {
      if ((await verifyManagedProviders(auth, expected)) !== installed) throw new Error(changed);
      await verifyDeployment();
    };
  }

  if (deployment)
    return { verify: await checkInstallation(deployment, !saved || saved.legacy === 1) };

  async function install() {
    const source = await deploymentRuntime(
      await bundle("packages/runtime-worker/src/index.ts"),
      config,
      join(storage.stateDirectory, "modules.json"),
    );
    const { databaseId } = await provisionDatabase(storage);
    const options = {
      ...runtime,
      ...providers,
      databaseId,
      source,
      ...(await provisionBuckets(storage, config)),
      ...runtimeSecrets(config, credentials, name),
    };
    // A timed-out upload can still complete after a retry.
    record(null, false);
    let installed: string;
    try {
      installed = await publishRuntime(auth, options);
    } catch (error) {
      if (error instanceof CloudflareError && error.rejected)
        db.prepare("DELETE FROM runtimes WHERE run_id = ?").run(runId);
      throw error;
    }
    record(installed, false);
    return checkInstallation(installed, false);
  }

  return { install };
}
