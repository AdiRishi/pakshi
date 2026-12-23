import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { encodeBuild, sealBuild } from "@repo/release-format";
import {
  deploy,
  manageDomain,
  readStandalone,
  reconcile,
  resetStaffPassword,
  rollback,
} from "@repo/standalone";
import * as Schema from "effect/Schema";

import { cloud, forms, legacyInstallation, publish, save, target } from "./host.ts";

await test("writes the selected member's reset link only to a private file for the verified Runtime", async (context) => {
  const { host, active, resetToken } = cloud(context);
  const { stateDirectory } = await deploy(publish(save("calendar")), host);
  host.cloudflare = async () => {
    throw new Error("D1 metadata access denied.");
  };
  const selected = { ...target, email: "ada@example.com" };
  const result = await resetStaffPassword(selected, host);
  assert.deepEqual(Object.keys(result), ["resetFile"]);
  assert.equal(statSync(result.resetFile).mode & 0o777, 0o600);
  assert.ok(result.resetFile.startsWith(stateDirectory + "/"));
  const link = new URL(readFileSync(result.resetFile, "utf8").trim());
  assert.equal(link.origin + link.pathname, "https://walks-runtime.test.workers.dev/studio/");
  assert.equal(link.search, "?access");
  assert.ok(link.hash === "#reset=" + resetToken);
  active.delete("walks-runtime");
  await assert.rejects(resetStaffPassword(selected, host), /Deployment changed/u);
});

function calendar() {
  return save("calendar", {
    auth: { id: "auth" },
    data: {
      id: "data",
      collections: {
        bookings: {
          label: "Bookings",
          fields: { places: "integer" },
          managed: { confirmedDate: "date" },
        },
      },
    },
  });
}

await test("a lost Site binding activation still produces just one public release", async (context) => {
  const { host, active } = cloud(context);
  const build = calendar();
  const activate = host.activateWorker;
  host.activateWorker = async (auth, worker) => {
    await activate(auth, worker);
    throw new Error("Lost reply");
  };
  await assert.rejects(deploy(publish(build), host), /Lost reply/);
  host.activateWorker = activate;
  const release = await deploy(publish(build), host);
  assert.equal(release.deployment, 1);
  assert.equal(release.buildId, build.id);
  assert.ok(active.has(target.name));
  await assert.rejects(rollback(target, host), /earlier build/);
});

await test("a newer CLI can publish new site code without changing the installed Runtime or mode", async (context) => {
  const { host } = cloud(context);
  const first = await deploy(publish(save("calendar")), host);
  const options = { ...publish(save("map")), runtimeSource: "a newer Runtime" };
  const next = await deploy(options, host);
  assert.equal(next.runtimeVersion, first.runtimeVersion);
  assert.notEqual(next.siteVersion, first.siteVersion);
  assert.equal(next.runId, first.runId);
  await assert.rejects(deploy({ ...options, mode: "production" }, host), /provider settings/u);
});

await test("an interrupted first publish can resume without a reserved Site Worker on older installations", async (context) => {
  const { host, active } = cloud(context);
  const options = publish(save("calendar"));
  const stage = host.stageSite;
  host.stageSite = async () => {
    throw new Error("interrupted before staging the site");
  };
  await assert.rejects(deploy(options, host), /interrupted before staging/u);
  const installed = active.get("walks-runtime");
  assert.ok(installed);
  // Older installations without private records did not deploy a binding target.
  active.delete(target.name);
  {
    using db = new DatabaseSync(
      join(".pakshi/deployments", target.accountId, target.name, "ledger.sqlite"),
    );
    db.exec("UPDATE ledger SET state = json_remove(state, '$.siteBinding')");
  }
  host.stageSite = stage;
  const live = await deploy(options, host);
  assert.equal(live.deployment, 1);
  assert.equal(live.runtimeVersion, installed.versionId);
});

await test("legacy provider settings require proof against the recorded Worker code before a new CLI can publish", async (context) => {
  const { host, options, first, sources } = await legacyInstallation(context);
  const newer = { ...options, runtimeSource: "newer" };
  await assert.rejects(
    deploy({ ...newer, authEmailFrom: "other@example.com" }, host),
    /provider settings/u,
  );
  sources.set(first.runtimeVersion, "wrong source");
  await assert.rejects(deploy(newer, host), /provider settings/u);
  sources.set(first.runtimeVersion, "trusted");
  const next = await deploy(newer, host);
  assert.equal(next.runtimeVersion, first.runtimeVersion);
  assert.equal(next.deployment, 2);
  sources.clear();
  const later = await deploy({ ...options, runtimeSource: "later" }, host);
  assert.equal(later.runtimeVersion, first.runtimeVersion);
  await assert.rejects(
    deploy({ ...newer, authEmailFrom: "other@example.com" }, host),
    /provider settings/u,
  );
});

await test("a retry keeps its provisioned database and rollback uses the sealed build and current Runtime", async (context) => {
  const { host, builds } = cloud(context);
  const first = save("map");
  const stageRuntime = host.stageRuntime;
  host.stageRuntime = async () => {
    throw new Error("interrupted");
  };
  await assert.rejects(deploy(publish(first), host), /interrupted/u);
  host.stageRuntime = stageRuntime;
  host.provisionDatabase = async () => ({ databaseId: "db-2", databaseName: "replacement" });
  const initial = await deploy(publish(first), host);
  assert.equal(initial.databaseId, "db-1");
  assert.equal(statSync(initial.headerFile).mode & 0o777, 0o600);
  const header = readFileSync(initial.headerFile, "utf8");
  const next = await deploy(publish(save("list")), host);
  const restored = await rollback(target, host);
  assert.deepEqual([initial.deployment, next.deployment, restored.deployment], [1, 2, 3]);
  assert.equal(restored.runtimeVersion, initial.runtimeVersion);
  assert.equal(restored.databaseId, initial.databaseId);
  assert.equal(readFileSync(restored.headerFile, "utf8"), header);
  assert.equal(restored.buildId, first.id);
  assert.equal(builds.get(restored.siteVersion)?.id, first.id);
  assert.notEqual(restored.siteVersion, initial.siteVersion);
});

await test("production Auth needs its own sender and reuses its private secret across interrupted deployments", async (context) => {
  const { host } = cloud(context);
  const build = save("members", { auth: { id: "auth" } });
  const options = { ...publish(build), mode: "production" as const };
  await assert.rejects(deploy(options, host), /PAKSHI_AUTH_EMAIL_FROM/u);
  assert.equal(existsSync(".pakshi/deployments"), false);
  const authEmailFrom = "members@example.com";
  const release = { ...options, authEmailFrom };
  const stage = host.stageRuntime;
  let firstSecret: string | undefined;
  host.stageRuntime = async (auth, runtime) => {
    assert.equal(runtime.authEmailFrom, authEmailFrom);
    assert.ok(runtime.siteAuthSecret);
    assert.notEqual(runtime.siteAuthSecret, runtime.staffToken);
    if (!firstSecret) {
      firstSecret = runtime.siteAuthSecret;
      throw new Error("interrupted");
    }
    assert.equal(runtime.siteAuthSecret, firstSecret);
    return stage(auth, runtime);
  };
  await assert.rejects(deploy(release, host), /interrupted/u);
  const live = await deploy(release, host);
  const file = join(live.stateDirectory, "site-auth.secret");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(readFileSync(file, "utf8"), firstSecret);
  await assert.rejects(
    deploy({ ...release, authEmailFrom: "another@example.com" }, host),
    /provider settings/u,
  );
});

await test("production releases pin the webhook destination, endpoint and key without storing credentials", async (context) => {
  const { host } = cloud(context);
  const build = save("enquiries", { forms: { ...forms, webhook: "dispatch" } });
  const options = { ...publish(build), mode: "production" as const };
  const webhook = {
    destination: "dispatch",
    url: "https://hooks.pakshi.dev/enquiries?key=private",
    secret: "whsec_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=",
  };
  await assert.rejects(
    deploy({ ...options, webhook: { ...webhook, destination: "other" } }, host),
    /PAKSHI_WEBHOOK_DESTINATION/u,
  );
  assert.equal(existsSync(".pakshi/deployments"), false);
  const stage = host.stageRuntime;
  host.stageRuntime = async (auth, runtime) => {
    assert.deepEqual(runtime.webhook, webhook);
    return stage(auth, runtime);
  };
  const release = await deploy({ ...options, webhook }, host);
  const ledger = readFileSync(join(release.stateDirectory, "ledger.sqlite"));
  for (const credential of [webhook.url, webhook.secret]) {
    assert.equal(ledger.includes(credential), false);
    assert.equal(JSON.stringify(release).includes(credential), false);
    assert.equal(Buffer.from(encodeBuild(build)).includes(credential), false);
  }
  for (const change of [
    { url: "https://hooks.pakshi.dev/other" },
    { secret: "whsec_BAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=" },
  ]) {
    await assert.rejects(
      deploy({ ...options, webhook: { ...webhook, ...change } }, host),
      /provider settings/u,
    );
  }
});

await test("simulated deployments ignore production webhook credentials across releases", async (context) => {
  const { host } = cloud(context);
  const options = publish(save("enquiries", { forms: { ...forms, webhook: "dispatch" } }));
  const stage = host.stageRuntime;
  host.stageRuntime = async (auth, runtime) => {
    assert.equal(runtime.webhook, undefined);
    return stage(auth, runtime);
  };
  const webhook = { destination: "other", url: "http://localhost", secret: "ignored" };
  const first = await deploy({ ...options, webhook }, host);
  const next = await deploy(options, host);
  assert.equal(next.runtimeVersion, first.runtimeVersion);
});

await test("clearing an unsent Site activation restores inspection of the last confirmed release", async (context) => {
  const { host } = cloud(context);
  const config = { auth: { id: "auth" } } as const;
  const initial = await deploy(publish(save("map", config)), host);
  host.activateWorker = async () => {
    throw new Error("offline");
  };
  await assert.rejects(deploy(publish(save("list", config)), host), /offline/u);
  const inspect = () =>
    readStandalone(
      target,
      { action: "inspect" },
      {
        ...host,
        installedStorage: async () => ({ databaseId: "db-1" }),
        verifyRuntimeStorage: async () => initial.runtimeVersion,
      },
    );
  await assert.rejects(inspect(), /Confirm the standalone deployment/u);
  const pending = await reconcile(target, host);
  assert.equal(pending.status, "pending");
  await reconcile({ ...target, confirmNotSent: "walks/" + pending.versionId }, host);
  using database = new DatabaseSync(":memory:");
  const query = Schema.decodeUnknownSync(
    Schema.Struct({ sql: Schema.String, params: Schema.Array(Schema.String) }),
  );
  const send: typeof fetch = async (input, init) => {
    const { sql, params } = query(await new Request(input, init).json());
    const results = database.prepare(sql).all(...params);
    return Response.json({ success: true, result: [{ success: true, results }] });
  };
  context.mock.method(globalThis, "fetch", send);
  const report = await inspect();
  assert.equal(report.identity.deployment, 1);
  assert.equal(report.buildId, initial.buildId);
});

await test("an unsent rollback stays blocked until the operator confirms its exact target and both Workers match", async (context) => {
  const { host, active } = cloud(context);
  await assert.rejects(reconcile(target, host), /No deployment ledger/u);
  const original = await deploy(publish(save("map")), host);
  await deploy(publish(save("list")), host);
  const activate = host.activateWorker;
  let versionId = "";
  host.activateWorker = async (_auth, worker) => {
    versionId = worker.versionId;
    throw new Error("offline");
  };
  await assert.rejects(rollback(target, host), /offline/u);
  host.activateWorker = activate;
  await assert.rejects(rollback(target, host), /unresolved/u);
  const pending = await reconcile(target, host);
  assert.deepEqual(pending, { status: "pending", worker: "walks", versionId });
  await assert.rejects(deploy(publish(save("grid")), host), /unresolved/u);
  const confirmation = { ...target, confirmNotSent: "walks/" + versionId };
  for (const confirmNotSent of ["walks-runtime/" + versionId, "walks/stale"]) {
    await assert.rejects(reconcile({ ...target, confirmNotSent }, host), /pending Worker/u);
  }
  for (const [name, live] of active) {
    active.set(name, { ...live, id: "redeployed" });
    await assert.rejects(reconcile(confirmation, host), /outside this ledger/u);
    active.set(name, live);
  }
  assert.deepEqual(await reconcile(target, host), pending);
  assert.equal((await reconcile(confirmation, host)).status, "cleared");
  await assert.rejects(reconcile(confirmation, host), /no pending activation/iu);
  assert.deepEqual(await reconcile(target, host), { status: "none" });
  const restored = await rollback(target, host);
  assert.equal(restored.deployment, 3);
  assert.equal(restored.buildId, original.buildId);
  assert.equal(restored.runtimeVersion, original.runtimeVersion);
});

for (const step of ["Site binding", "Runtime", "first public Site"]) {
  await test(`an unsent ${step} activation can be cleared without discarding the confirmed deployments`, async (context) => {
    const { host, active, builds } = cloud(context);
    const options = publish(calendar());
    const activate = host.activateWorker;
    let version = "";
    host.activateWorker = async (auth, worker) => {
      const kind =
        worker.name === "walks-runtime"
          ? "Runtime"
          : builds.has(worker.versionId)
            ? "first public Site"
            : "Site binding";
      if (kind !== step) return activate(auth, worker);
      version = worker.versionId;
      throw new Error("offline");
    };
    await assert.rejects(deploy(options, host), /offline/u);
    host.activateWorker = activate;
    await assert.rejects(deploy(options, host), /unresolved/u);
    const worker = step === "Runtime" ? "walks-runtime" : "walks";
    assert.deepEqual(await reconcile(target, host), {
      status: "pending",
      worker,
      versionId: version,
    });
    const confirmation = { ...target, confirmNotSent: worker + "/" + version };
    const binding = active.get("walks");
    if (binding) {
      active.set("walks", { ...binding, id: "redeployed" });
      await assert.rejects(reconcile(confirmation, host), /outside this ledger/u);
      active.set("walks", binding);
    }
    const runtime = active.get("walks-runtime");
    await reconcile(confirmation, host);
    if (binding)
      host.stageSiteTarget = async () => {
        throw new Error("Unexpected replacement binding");
      };
    const live = await deploy(options, host);
    assert.equal(live.deployment, 1);
    assert.equal(live.buildId, options.build.id);
    if (runtime) assert.equal(live.runtimeVersion, runtime.versionId);
  });
}

await test("a delayed activation blocks other releases until Cloudflare reports its version", async (context) => {
  const { host, active } = cloud(context);
  await deploy(publish(save("map")), host);
  const next = publish(save("list"));
  let late = "";
  host.activateWorker = async (_auth, { versionId }) => {
    late = versionId;
    throw new Error("timeout");
  };
  await assert.rejects(deploy(next, host), /timeout/u);
  await assert.rejects(deploy(publish(save("grid")), host), /unresolved/u);
  await assert.rejects(deploy(next, host), /unresolved/u);
  active.set(target.name, { id: "delayed", versionId: late });
  await assert.rejects(
    reconcile({ ...target, confirmNotSent: "walks/" + late }, host),
    /already active/u,
  );
  const live = await deploy(next, host);
  assert.equal(live.deployment, 2);
  assert.equal(live.siteVersion, late);
});

await test("another deployment cannot race a running release or overwrite a replacement of the same version", async (context) => {
  const { host, active } = cloud(context);
  const first = publish(save("map"));
  const next = publish(save("list"));
  const running = deploy(first, host);
  await assert.rejects(deploy(next, host), /deployment is running/u);
  const initial = await running;
  active.set(target.name, { id: "other", versionId: initial.siteVersion });
  await assert.rejects(deploy(next, host), /outside this ledger/u);
  assert.equal(active.get(target.name)?.id, "other");
});

await test("rollback can restore a healthy build after an activation whose response was lost", async (context) => {
  const { host } = cloud(context);
  const initial = await deploy(publish(save("map")), host);
  const activate = host.activateWorker;
  host.activateWorker = async (auth, worker) => {
    await activate(auth, worker);
    throw new Error("connection reset");
  };
  await assert.rejects(deploy(publish(save("list")), host), /connection reset/u);
  host.activateWorker = activate;
  const restored = await rollback(target, host);
  assert.equal(restored.buildId, initial.buildId);
  assert.equal(restored.deployment, 3);
});

await test("a media-only site attaches its bucket and schedules abandoned upload cleanup", async (context) => {
  const { host } = cloud(context);
  const build = save("library", { media: { id: "media" } });
  host.provisionBuckets = async ({ name }) => ({ mediaBucketName: name + "-images" });
  let schedules: readonly string[] | undefined;
  host.configureWorker = async (_auth, worker) => {
    if (worker.name === "walks-runtime") schedules = worker.schedules;
  };
  const stage = host.stageRuntime;
  host.stageRuntime = async (auth, runtime) => {
    assert.equal(runtime.mediaBucketName, "walks-images");
    return stage(auth, runtime);
  };
  await deploy(publish(build), host);
  assert.deepEqual(schedules, ["* * * * *"]);
});

await test("text-only Forms keeps a private replay secret across retries and schedules retention", async (context) => {
  const { host } = cloud(context);
  const release = publish(save("enquiry"));
  const stage = host.stageRuntime;
  let secret: string | undefined;
  host.stageRuntime = async (auth, runtime) => {
    assert.ok(runtime.formReplaySecret);
    assert.notEqual(runtime.formReplaySecret, runtime.staffToken);
    assert.equal(runtime.siteAuthSecret, undefined);
    if (!secret) {
      secret = runtime.formReplaySecret;
      throw new Error("interrupted");
    }
    assert.equal(runtime.formReplaySecret, secret);
    return stage(auth, runtime);
  };
  let schedules: readonly string[] | undefined;
  host.configureWorker = async (_auth, worker) => {
    if (worker.name === "walks-runtime") schedules = worker.schedules;
  };
  await assert.rejects(deploy(release, host), /interrupted/u);
  const live = await deploy(release, host);
  assert.deepEqual(schedules, ["* * * * *"]);
  const file = join(live.stateDirectory, "form-replay.secret");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(readFileSync(file, "utf8"), secret);
});

await test("Forms schedules cleanup even before staff add the first file question", async (context) => {
  const { host } = cloud(context);
  const build = save("registration", {
    forms: {
      id: "forms",
      definitions: { registration: { controls: ["file"], required: {}, initialQuestions: [] } },
    },
  });
  host.provisionBuckets = async ({ name }) => ({ formFilesBucketName: name + "-uploads" });
  let schedules: readonly string[] | undefined;
  host.configureWorker = async (_auth, worker) => {
    if (worker.name === "walks-runtime") schedules = worker.schedules;
  };
  const stage = host.stageRuntime;
  host.stageRuntime = async (auth, runtime) => {
    assert.equal(runtime.formFilesBucketName, "walks-uploads");
    return stage(auth, runtime);
  };
  await deploy(publish(build), host);
  assert.deepEqual(schedules, ["* * * * *"]);
});

await test("a content-only site schedules publication and refuses an incompatible locale change", async (context) => {
  const { host, active } = cloud(context);
  const content = {
    id: "content",
    locales: ["en", "fr"],
    defaultLocale: "en",
    collections: {
      walks: { publishing: true, fields: { title: { type: "text", localized: true } } },
    },
  } as const;
  const first = save("calendar", { content });
  let schedules: readonly string[] | undefined;
  host.configureWorker = async (_auth, worker) => {
    if (worker.name === "walks-runtime") schedules = worker.schedules;
  };
  const initial = await deploy(publish(first), host);
  assert.deepEqual(schedules, ["* * * * *"]);
  const changed = sealBuild({ ...first, config: { content: { ...content, defaultLocale: "fr" } } });
  await assert.rejects(deploy(publish(changed), host), /different module configuration/u);
  assert.equal(active.get(target.name)?.versionId, initial.siteVersion);
});

await test("an incompatible Forms build leaves the live site and Runtime untouched", async (context) => {
  const { host, active } = cloud(context);
  const first = save("map");
  const initial = await deploy(publish(first), host);
  const changed = sealBuild({ ...first, config: { forms: { ...forms, notify: "team" } } });
  await assert.rejects(deploy(publish(changed), host), /different module configuration/u);
  assert.equal(active.get(target.name)?.versionId, initial.siteVersion);
  assert.equal(active.get(target.name + "-runtime")?.versionId, initial.runtimeVersion);
});

await test("a reachable page cannot confirm a release while its scripts or styles are stale", async (context) => {
  const { host } = cloud(context);
  await deploy(publish(save("map")), host);
  const next = save("list");
  const request = host.fetch;
  const stale = new Set(["/assets/list-Xb6x2vDt.js", "/assets/list-q4x5evDX.css"]);
  const waiting = new Set(stale);
  host.fetch = async (input, init) => {
    const url = new URL(new Request(input, init).url);
    if (stale.delete(url.pathname)) return new Response("map");
    const response = await request(input, init);
    if (response.ok) waiting.delete(url.pathname);
    return response;
  };
  const live = await deploy(publish(next), host);
  assert.equal(live.buildId, next.id);
  assert.deepEqual([...waiting], []);
});

await test("retrying a rollback after the activation reply is lost keeps the restored build", async (context) => {
  const { host } = cloud(context);
  const original = await deploy(publish(save("map")), host);
  await deploy(publish(save("list")), host);
  const activate = host.activateWorker;
  host.activateWorker = async (...args) => {
    await activate(...args);
    throw new Error("lost reply");
  };
  await assert.rejects(rollback(target, host), /lost reply/u);
  host.activateWorker = activate;
  const recovered = await rollback(target, host);
  assert.equal(recovered.buildId, original.buildId);
  assert.equal(recovered.deployment, 3);
});

await test("a standalone hostname survives a lost status response and republish, and detach only removes its recorded binding", async (context) => {
  const { host, active } = cloud(context);
  const hostname = "walks.example.com";
  const zoneId = "b".repeat(32);
  const attach = { ...target, action: "attach" as const, hostname, zoneId };
  const detach = { ...target, action: "detach" as const, hostname };
  const resourceId = "c".repeat(32);
  let connected = false;
  let available = false;
  const domainHost: NonNullable<Parameters<typeof manageDomain>[1]> = {
    ...host,
    async installedStorage() {
      throw new Error("This site does not use Auth");
    },
    async verifyRuntimeStorage() {
      throw new Error("This site does not use Auth");
    },
    async syncAuthOrigin() {
      throw new Error("This site does not use Auth");
    },
    createDomainProvider() {
      return {
        async attach(binding) {
          assert.deepEqual(binding, { kind: "worker", hostname, zoneId, service: target.name });
          if (connected) throw new Error("Existing binding.");
          connected = true;
          return resourceId;
        },
        async status(binding, id) {
          assert.equal(binding.hostname, hostname);
          assert.equal(id, resourceId);
          if (!available) throw new Error("Timeout");
          return {
            active: connected,
            hostnameStatus: "active",
            certificateStatus: "active",
            records: [],
          };
        },
        async detach(binding, id) {
          assert.equal(binding.service, target.name);
          assert.equal(id, resourceId);
          connected = false;
        },
      };
    },
  };

  await assert.rejects(manageDomain(attach, domainHost), /No deployment ledger/u);
  assert.equal(existsSync(".pakshi/deployments"), false);
  await deploy(publish(save("map")), host);
  await assert.rejects(manageDomain(attach, domainHost), /Timeout/u);
  available = true;
  await deploy(publish(save("grid")), host);
  assert.equal((await manageDomain(attach, domainHost)).status, "active");
  await assert.rejects(
    manageDomain({ ...detach, hostname: "other.example.com" }, domainHost),
    /already connected/u,
  );
  const live = active.get(target.name);
  assert.ok(live);
  active.set(target.name, { ...live, id: "another-deployment" });
  await assert.rejects(manageDomain(detach, domainHost), /outside this ledger/u);
  assert.ok(connected);
  active.set(target.name, live);
  await manageDomain(detach, domainHost);
  assert.equal(connected, false);
  await assert.rejects(
    manageDomain({ ...target, action: "status", hostname }, domainHost),
    /no connected domain/u,
  );
});

await test("site sign-in follows certificate status and a storage mismatch blocks domain release", async (context) => {
  const { host } = cloud(context);
  await deploy(publish(save("members", { auth: { id: "auth" } })), host);
  const hostname = "members.example.com";
  let attached = false;
  let active = false;
  let databaseId = "db-1";
  const origins = new Set<string>();
  const domainHost: NonNullable<Parameters<typeof manageDomain>[1]> = {
    ...host,
    async installedStorage() {
      return { databaseId };
    },
    async verifyRuntimeStorage() {
      return "runtime-version";
    },
    async syncAuthOrigin(auth, change) {
      assert.equal(auth.token, "token");
      assert.equal(change.databaseId, "db-1");
      if (change.active) origins.add(change.hostname);
      else origins.delete(change.hostname);
    },
    createDomainProvider() {
      return {
        async attach() {
          attached = true;
          return "b".repeat(32);
        },
        async status() {
          return {
            active,
            hostnameStatus: "active",
            certificateStatus: active ? "active" : "pending",
            records: [],
          };
        },
        async detach() {
          attached = false;
        },
      };
    },
  };
  await manageDomain({ ...target, action: "attach", hostname, zoneId: "c".repeat(32) }, domainHost);
  assert.equal(origins.size, 0);
  active = true;
  await manageDomain({ ...target, action: "status", hostname }, domainHost);
  assert.ok(origins.has(hostname));
  databaseId = "another-db";
  const detach = { ...target, action: "detach" as const, hostname };
  await assert.rejects(manageDomain(detach, domainHost), /provisioned database/u);
  assert.ok(attached);
  databaseId = "db-1";
  await manageDomain(detach, domainHost);
  assert.equal(origins.size, 0);
  assert.equal(attached, false);
});

await test("inspection rejects a replaced Runtime even when the site deployment is unchanged", async (context) => {
  const { host, active } = cloud(context);
  await deploy(publish(save("map")), host);
  active.set("walks-runtime", { id: "unexpected", versionId: "replacement" });
  await assert.rejects(
    readStandalone(
      target,
      { action: "inspect" },
      {
        ...host,
        installedStorage: async () => ({ databaseId: "db-1" }),
        verifyRuntimeStorage: async () => "replacement",
      },
    ),
    /outside this ledger/u,
  );
});
