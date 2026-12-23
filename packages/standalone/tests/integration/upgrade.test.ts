import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { CloudflareError } from "@repo/publish-worker";
import { encodeBuild } from "@repo/release-format";
import { deploy, readStandalone, reconcile, rollback, upgrade } from "@repo/standalone";

import { cloud, forms, legacyInstallation, publish, save, target } from "./host.ts";

const upgradeOptions = {
  ...target,
  runtimeSource: "new Runtime",
  runtimeMajor: 0,
  mode: "simulated" as const,
};

await test("an upgrade keeps the confirmed site and a later rollback retains the upgraded Runtime", async (context) => {
  const { host, active, sources } = cloud(context);
  const original = await deploy(publish(save("map")), host);
  const latest = await deploy(publish(save("calendar")), host);
  const site = active.get(target.name);
  const header = readFileSync(latest.headerFile, "utf8");
  const replay = readFileSync(join(latest.stateDirectory, "form-replay.secret"), "utf8");
  writeFileSync(".pakshi/builds/current", save("unpublished").id);
  const upgraded = await upgrade(upgradeOptions, host);
  assert.deepEqual(active.get(target.name), site);
  assert.equal(upgraded.siteVersion, latest.siteVersion);
  assert.equal(upgraded.buildId, latest.buildId);
  assert.equal(upgraded.runId, latest.runId);
  assert.equal(upgraded.databaseId, latest.databaseId);
  assert.equal(readFileSync(upgraded.headerFile, "utf8"), header);
  assert.equal(readFileSync(join(upgraded.stateDirectory, "form-replay.secret"), "utf8"), replay);
  assert.notEqual(upgraded.runtimeVersion, latest.runtimeVersion);
  assert.equal(sources.get(upgraded.runtimeVersion), "new Runtime");
  assert.equal(upgraded.deployment, 3);
  const restored = await rollback(target, host);
  assert.equal(restored.buildId, original.buildId);
  assert.equal(restored.runtimeVersion, upgraded.runtimeVersion);
  assert.equal(restored.deployment, 4);
  const published = await deploy(publish(save("list")), host);
  assert.equal(published.runtimeVersion, upgraded.runtimeVersion);
  assert.equal(published.deployment, 5);
});

await test("upgrading a legacy Runtime requires the original provider settings and preserves visitor sign-in", async (context) => {
  const { host, options, first } = await legacyInstallation(context);
  const secret = join(first.stateDirectory, "site-auth.secret");
  const previous = readFileSync(secret, "utf8");
  const input = { ...upgradeOptions, mode: "production" as const };
  await assert.rejects(
    upgrade({ ...input, authEmailFrom: "someone-else@example.com" }, host),
    /provider settings/u,
  );
  const upgraded = await upgrade({ ...input, authEmailFrom: options.authEmailFrom }, host);
  assert.equal(upgraded.deployment, 2);
  assert.equal(upgraded.siteVersion, first.siteVersion);
  assert.equal(readFileSync(secret, "utf8"), previous);
  const next = await deploy(options, host);
  assert.equal(next.runtimeVersion, upgraded.runtimeVersion);
});

await test("an older Forms database stays on its working Runtime until retention is installed", async (context) => {
  const { host, options, first, active } = await legacyInstallation(context, {
    auth: { id: "auth" },
    forms,
  });
  const send = host.fetch;
  host.fetch = async (input, init) => {
    const url = new URL(new Request(input, init).url);
    if (url.pathname.endsWith("/d1/database/db-1/query"))
      return Response.json({
        success: true,
        result: [
          {
            success: true,
            results: [
              {
                names: JSON.stringify([
                  "forms_revisions",
                  "forms_drafts",
                  "forms_submissions",
                  "forms_inbox",
                ]),
              },
            ],
          },
        ],
      });
    return send(input, init);
  };
  await assert.rejects(upgrade(options, host), /Forms retention/u);
  assert.equal(active.get("walks-runtime")?.versionId, first.runtimeVersion);
  assert.deepEqual(await reconcile(target, host), { status: "none" });
});

await test("a new private records build requires an explicit upgrade of a legacy Runtime", async (context) => {
  const { host, options, first, active } = await legacyInstallation(context, {
    auth: { id: "auth" },
    data: {
      id: "data",
      collections: { visits: { label: "Visits", fields: { date: "date" }, managed: {} } },
    },
  });
  const next = { ...options, build: save("history", options.build.config) };
  await deploy(options, host);
  await assert.rejects(deploy(next, host), /pakshi upgrade/u);
  assert.equal(active.get("walks-runtime")?.versionId, first.runtimeVersion);
  const upgraded = await upgrade(options, host);
  const release = await deploy(next, host);
  assert.equal(release.runtimeVersion, upgraded.runtimeVersion);
  assert.equal(release.buildId, next.build.id);
});

await test("an upgrade needs an installed site, a compatible SDK and the installed Pakshi major", async (context) => {
  const { host, active } = cloud(context);
  await assert.rejects(upgrade(upgradeOptions, host), /No deployment ledger/u);
  assert.equal(existsSync(".pakshi/deployments"), false);
  const build = save("map");
  const first = await deploy(publish(build), host);
  await assert.rejects(upgrade({ ...upgradeOptions, runtimeMajor: 1 }, host), /major version/u);
  await assert.rejects(
    upgrade({ ...upgradeOptions, mode: "production" }, host),
    /provider settings/u,
  );
  const bytes = Buffer.from(encodeBuild(build));
  bytes.write("modules-v1", bytes.indexOf("modules-v2"));
  writeFileSync(join(".pakshi/builds", build.id), bytes);
  await assert.rejects(upgrade(upgradeOptions, host), /modules-v2/u);
  assert.equal(active.get("walks-runtime")?.versionId, first.runtimeVersion);
  assert.equal(active.get("walks")?.versionId, first.siteVersion);
  assert.deepEqual(await reconcile(target, host), { status: "none" });
});

await test("the Runtime cannot change while a Site Worker switch is unresolved", async (context) => {
  const { host, active } = cloud(context);
  const first = await deploy(publish(save("map")), host);
  const activate = host.activateWorker;
  host.activateWorker = async (auth, worker) => {
    await activate(auth, worker);
    throw new Error("lost reply");
  };
  const update = publish(save("calendar"));
  await assert.rejects(deploy(update, host), /lost reply/u);
  await assert.rejects(upgrade(upgradeOptions, host), /Confirm the standalone deployment/u);
  assert.equal(active.get("walks-runtime")?.versionId, first.runtimeVersion);
  host.activateWorker = activate;
  const current = await deploy(update, host);
  assert.equal((await upgrade(upgradeOptions, host)).siteVersion, current.siteVersion);
});

await test("a lost staging reply leaves traffic on the installed Runtime and permits another upload", async (context) => {
  const { host, active } = cloud(context);
  const first = await deploy(publish(save("map")), host);
  const stage = host.stageRuntimeUpgrade;
  let abandoned = "";
  host.stageRuntimeUpgrade = async (auth, input) => {
    abandoned = await stage(auth, input);
    throw new Error("lost upload reply");
  };
  await assert.rejects(upgrade(upgradeOptions, host), /lost upload reply/u);
  assert.equal(active.get("walks-runtime")?.versionId, first.runtimeVersion);
  assert.deepEqual(await reconcile(target, host), { status: "none" });
  host.stageRuntimeUpgrade = stage;
  const retry = await upgrade(upgradeOptions, host);
  assert.notEqual(retry.runtimeVersion, abandoned);
  assert.equal(retry.siteVersion, first.siteVersion);
  assert.equal(retry.deployment, 2);
});

await test("the Runtime stays on its current version when the provisioned database differs", async (context) => {
  const { host, active } = cloud(context);
  const release = await deploy(publish(save("map")), host);
  host.installedStorage = async () => ({ databaseId: "another-database" });
  await assert.rejects(upgrade(upgradeOptions, host), /provisioned database/u);
  assert.equal(active.get("walks-runtime")?.versionId, release.runtimeVersion);
  assert.deepEqual(await reconcile(target, host), { status: "none" });
});

for (const worker of ["walks", "walks-runtime"]) {
  await test(`a change to ${worker} while staging blocks the Runtime switch`, async (context) => {
    const { host, active } = cloud(context);
    const first = await deploy(publish(save("map")), host);
    const stage = host.stageRuntimeUpgrade;
    host.stageRuntimeUpgrade = async (auth, options) => {
      const staged = await stage(auth, options);
      const live = active.get(worker);
      assert.ok(live);
      active.set(worker, { ...live, id: "another-deployment" });
      return staged;
    };
    await assert.rejects(upgrade(upgradeOptions, host), /outside this ledger/u);
    assert.equal(active.get("walks-runtime")?.versionId, first.runtimeVersion);
    assert.equal(active.get(worker)?.id, "another-deployment");
    assert.deepEqual(await reconcile(target, host), { status: "none" });
  });
}

await test("a delayed Runtime activation blocks publication and resumes only its original version", async (context) => {
  const { host, active, sources } = cloud(context);
  const first = await deploy(publish(save("map")), host);
  let versionId = "";
  host.activateWorker = async (_auth, worker) => {
    versionId = worker.versionId;
    throw new Error("timeout");
  };
  await assert.rejects(upgrade(upgradeOptions, host), /timeout/u);
  const pending = { status: "pending", worker: "walks-runtime", versionId };
  assert.deepEqual(await reconcile(target, host), pending);
  await assert.rejects(upgrade(upgradeOptions, host), /unresolved/u);
  await assert.rejects(deploy(publish(save("list")), host), /upgrade is pending/u);
  await assert.rejects(rollback(target, host), /upgrade is pending/u);
  await assert.rejects(
    readStandalone(target, { action: "inspect" }, host),
    /Confirm the standalone deployment/u,
  );
  assert.equal(active.get("walks-runtime")?.versionId, first.runtimeVersion);
  active.set("walks-runtime", { id: "late", versionId });
  await assert.rejects(
    reconcile({ ...target, confirmNotSent: "walks-runtime/" + versionId }, host),
    /already active/u,
  );
  const live = await upgrade({ ...upgradeOptions, runtimeSource: "different" }, host);
  assert.equal(live.runtimeVersion, pending.versionId);
  assert.equal(sources.get(live.runtimeVersion), "new Runtime");
  assert.equal(live.siteVersion, first.siteVersion);
  assert.equal(live.deployment, 2);
  assert.deepEqual(await reconcile(target, host), { status: "none" });
});

await test("an unsent upgrade clears only its pending version after both deployments match", async (context) => {
  const { host, active } = cloud(context);
  const first = await deploy(publish(save("map")), host);
  const activate = host.activateWorker;
  host.activateWorker = async () => {
    throw new Error("offline");
  };
  await assert.rejects(upgrade(upgradeOptions, host), /offline/u);
  host.activateWorker = activate;
  const pending = await reconcile(target, host);
  assert.equal(pending.status, "pending");
  const confirmation = { ...target, confirmNotSent: "walks-runtime/" + pending.versionId };
  await assert.rejects(
    reconcile({ ...target, confirmNotSent: "walks-runtime/" + first.runtimeVersion }, host),
    /pending Worker/u,
  );
  for (const [worker, live] of active) {
    active.set(worker, { ...live, id: "unrecorded" });
    await assert.rejects(reconcile(confirmation, host), /outside this ledger/u);
    active.set(worker, live);
  }
  assert.deepEqual(await reconcile(target, host), pending);
  assert.equal((await reconcile(confirmation, host)).status, "cleared");
  const next = await deploy(publish(save("list")), host);
  assert.equal(next.runtimeVersion, first.runtimeVersion);
  assert.equal(next.deployment, 2);
  assert.equal((await upgrade(upgradeOptions, host)).deployment, 3);
});

await test("a rejected upgrade leaves the previous Runtime available for a site release", async (context) => {
  const { host } = cloud(context);
  const first = await deploy(publish(save("map")), host);
  const activate = host.activateWorker;
  host.activateWorker = async () => {
    throw new CloudflareError(400, [10021]);
  };
  await assert.rejects(upgrade(upgradeOptions, host), /10021/u);
  assert.deepEqual(await reconcile(target, host), { status: "none" });
  host.activateWorker = activate;
  const next = await deploy(publish(save("grid")), host);
  assert.equal(next.runtimeVersion, first.runtimeVersion);
  assert.equal(next.deployment, 2);
});

await test("a failed upgrade check pins the observed deployment until the same Runtime passes", async (context) => {
  const { host, active } = cloud(context);
  const first = await deploy(publish(save("map")), host);
  const fetch = host.fetch;
  let propagating = true;
  host.fetch = async (input, init) => {
    if (new URL(new Request(input, init).url).pathname === "/initialize") {
      if (propagating) {
        propagating = false;
        return new Response(first.runId);
      }
      return new Response("Module rejected", { status: 400 });
    }
    return fetch(input, init);
  };
  await assert.rejects(upgrade(upgradeOptions, host), /rejected the module configuration/u);
  host.fetch = fetch;
  const upgraded = active.get("walks-runtime");
  assert.ok(upgraded);
  active.set("walks-runtime", { ...upgraded, id: "redeployed" });
  await assert.rejects(upgrade(upgradeOptions, host), /outside this ledger/u);
  active.set("walks-runtime", upgraded);
  const restored = await upgrade(upgradeOptions, host);
  assert.equal(restored.runtimeVersion, upgraded.versionId);
  assert.equal(restored.deployment, 2);
});
