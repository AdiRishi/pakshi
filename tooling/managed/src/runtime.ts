import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { digestSchema, type Route } from "@repo/domains";
import { installedStorage, provisionBuckets, provisionDatabase } from "@repo/provision";
import { readRuntimeSecrets, runtimeSecrets } from "@repo/provision/runtime-secrets";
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
  route: Route | null;
  upgrade: { name: string; expectedReady: string } | undefined;
  confirm: string | undefined;
  notSent: string | undefined;
  runtime: Pick<
    Parameters<typeof publishRuntime>[1],
    | "name"
    | "namespace"
    | "preview"
    | "queueName"
    | "runId"
    | "staffToken"
    | "config"
    | "siteOrigin"
    | "mode"
    | "workflowHost"
    | "paymentUrl"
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
  route,
  upgrade,
  confirm,
  notSent,
  runtime,
}: Installation) {
  const { namespace, runId, staffToken, config } = runtime;
  const name = route?.runtime ?? runtime.name;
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
  // The original script is keyed by run ID. Each upgrade shares that ID but has its own deployment pin.
  const key = (script: string) => (script === runtime.name ? runId : runId + "/" + script);
  const saved = db.prepare("SELECT * FROM runtimes WHERE run_id = ?").get(key(name));
  if (saved && (saved.account !== auth.accountId || saved.namespace !== namespace))
    throw new Error(replaced);
  if (saved && saved.fingerprint !== fingerprint) throw new Error(changed);
  function record(
    script: string,
    id: string | null,
    legacy: boolean,
    pending: string | null = null,
  ) {
    db.prepare("INSERT OR REPLACE INTO runtimes VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      key(script),
      auth.accountId,
      namespace,
      fingerprint,
      id,
      Number(legacy),
      pending,
    );
  }
  const target = { name, namespace };
  const deployment = await managedDeployment(auth, target).catch((error) => {
    if (
      !route &&
      !saved?.deployment &&
      error instanceof CloudflareError &&
      error.status === 404 &&
      error.codes.includes(10007)
    )
      return;
    throw error;
  });
  if ((!deployment && route) || (saved?.deployment && saved.deployment !== deployment))
    throw new Error(replaced);
  if (confirm !== undefined && deployment !== confirm)
    throw new Error("Confirm only the exact deployment of the existing Runtime.");

  if (notSent && (deployment || saved?.pending !== notSent))
    throw new Error("The confirmation must match the pending upload.");
  if (!deployment && saved && !notSent)
    throw new Error(
      `The Runtime upload is unresolved. Only if the request never left the host, repeat publish with --confirm-not-sent ${z.uuidv4().parse(saved.pending)}.`,
    );

  async function checkInstallation(script: string, id: string, allowLegacy: boolean) {
    const expected = {
      ...runtime,
      ...providers,
      name: script,
      ...(await installedStorage(storage, config)),
    };
    const installed = await verifyManagedProviders(auth, expected);
    if (installed !== fingerprint && (installed !== undefined || !allowLegacy))
      throw new Error(changed);
    async function verifyDeployment() {
      if ((await managedDeployment(auth, expected)) !== id) throw new Error(replaced);
    }
    await verifyDeployment();
    async function verify() {
      if ((await verifyManagedProviders(auth, expected)) !== installed) throw new Error(changed);
      await verifyDeployment();
    }
    return { expected, verify, legacy: installed === undefined };
  }

  async function source() {
    return deploymentRuntime(await bundle("packages/runtime-worker/src/index.ts"), config, {
      catalogue: join(storage.stateDirectory, "modules.json"),
    });
  }

  if (deployment) {
    const active = await checkInstallation(
      name,
      deployment,
      !route?.runtimeAttempt && (!saved || saved.legacy === 1),
    );
    if (!saved?.deployment) {
      if (!confirm && (providers.email || providers.authEmailFrom || providers.webhook)) {
        throw new Error(
          `Verify the original provider settings as the owner and repeat publish with --confirm-existing-runtime ${deployment}.`,
        );
      }
      record(name, deployment, active.legacy);
    }
    if (!upgrade) return { verify: active.verify };

    function complete(script: string) {
      db.prepare("UPDATE runtimes SET pending = NULL WHERE run_id = ?").run(key(script));
    }
    // A lost activation reply leaves the candidate's readiness proof on its deployment pin.
    if (
      route?.runtimeAttempt &&
      route.runtimeAttempt === route.attempt &&
      saved?.deployment &&
      saved.pending
    ) {
      return {
        verify: active.verify,
        resume: digestSchema.parse(saved.pending),
        complete: () => complete(name),
      };
    }

    const options = {
      ...active.expected,
      name: upgrade.name,
      ...readRuntimeSecrets(config, credentials, runtime.name),
      source: await source(),
    };
    const id = await publishRuntime(auth, options);
    const candidate = await checkInstallation(upgrade.name, id, false);
    record(upgrade.name, id, false, upgrade.expectedReady);
    return {
      verify: candidate.verify,
      verifyLive: active.verify,
      complete: () => complete(options.name),
    };
  }

  async function install() {
    const code = await source();
    const { databaseId } = await provisionDatabase(storage);
    const options = {
      ...runtime,
      ...providers,
      databaseId,
      source: code,
      ...(await provisionBuckets(storage, config)),
      ...runtimeSecrets(config, credentials, name),
    };
    // A timed-out upload can still complete after a retry.
    record(name, null, false, randomUUID());
    let installed: string;
    try {
      installed = await publishRuntime(auth, options);
    } catch (error) {
      if (error instanceof CloudflareError && error.rejected)
        db.prepare("DELETE FROM runtimes WHERE run_id = ?").run(runId);
      throw error;
    }
    record(name, installed, false);
    return (await checkInstallation(name, installed, false)).verify;
  }

  return { install };
}
