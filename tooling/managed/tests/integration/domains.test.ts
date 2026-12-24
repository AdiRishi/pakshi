import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";

import { createControl } from "@repo/cloud-client";
import { domainChangeSchema, siteName, type DomainClaim } from "@repo/domains";
import type { DomainTarget } from "@repo/hostnames";

import { lockOperator, manageDomain } from "../../src/domains.ts";

const hostname = "maps.example.com";
const zone = "b".repeat(32);
const attach = ["attach", hostname, "--zone-id", zone];
const canonical = "private-site-walks.operator.workers.dev";
const release = {
  project: "walks",
  environment: "production" as const,
  attempt: randomUUID(),
  buildId: "a".repeat(64),
  deployment: 1,
};
const route = {
  ...release,
  installationBuild: release.buildId,
  schema: "d".repeat(64),
  site: siteName(release),
  runtime: "runtime-production-walks",
  hostname: canonical,
  owner: "club",
  activatedBy: "club",
  accessDigest: "c".repeat(64),
};

function installation(context: TestContext) {
  const directory = mkdtempDisposableSync(join(tmpdir(), "operator-"));
  context.after(() => directory.remove());
  const claims = new Map<string, DomainClaim>();
  const bindings = new Map<string, DomainTarget>();
  const dns = new Set<string>();
  const origins = new Set<string>();
  const network = {
    ready: false,
    loseProof: false,
    unavailable: false,
    databaseOffline: false,
    role: "owner",
  };
  const api = createControl("https://api.example.com", "owner-session", async (request) => {
    assert.equal(request.headers.get("Authorization"), "Bearer owner-session");
    const path = new URL(request.url).pathname;
    if (path === "/projects/walks")
      return Response.json({
        route,
        hostname: canonical,
        environment: "production",
        owner: "club",
        role: network.role,
      });
    assert.equal(request.headers.get("X-Pakshi-Activation"), "operator-secret");
    const name = path.split("/").at(-1);
    assert.ok(name);
    const claim = claims.get(name);
    if (request.method === "GET")
      return Response.json(
        claim?.state === "detached"
          ? { state: claim.state, generation: claim.generation }
          : (claim ?? null),
      );
    const change = domainChangeSchema.parse(await request.json());
    assert.equal(change.hostname, name);
    if (
      change.action === "detach" &&
      [...claims.values()].some(
        (alias) => alias.state === "active" && alias.primary?.hostname === name,
      )
    )
      return new Response("Disconnect the alias first", { status: 409 });
    const { generation, providerId } = change;
    if (change.action === "activate" || !claim)
      assert.equal(change.previousGeneration, claim?.generation);
    else assert.equal(generation, claim?.generation);
    const next: DomainClaim = {
      state: change.action === "activate" ? "active" : "detached",
      hostname: name,
      generation,
      providerId,
      canonical,
      owner: "club",
      environment: "production",
      project: "walks",
    };
    if (change.action === "activate" && change.primary) {
      const primary = claims.get(change.primary);
      assert.ok(primary);
      next.primary = { hostname: primary.hostname, generation: primary.generation };
    }
    claims.set(name, next);
    return Response.json(next);
  });

  async function run(args: string[]) {
    using db = new DatabaseSync(join(directory.path, "operator.sqlite"));
    lockOperator(db);
    return await manageDomain(args, {
      db,
      api,
      canonical,
      project: "walks",
      owner: "club",
      actor: "club",
      environment: "production",
      installation: "private",
      activationToken: "operator-secret",
      auth: { accountId: "a".repeat(32), token: "account" },
      async activeDeployment() {
        return { id: "dispatch", versionId: "version" };
      },
      async syncOrigin({ hostname, active, buildId }) {
        assert.equal(buildId, release.buildId);
        if (network.databaseOffline) throw new Error("D1 unavailable");
        if (active) origins.add(hostname);
        else origins.delete(hostname);
      },
      provider: {
        async verifyOwnership(name, generation) {
          return dns.has(`_pakshi.${name} pakshi=${generation}`);
        },
        async attach(target) {
          if (bindings.has(target.hostname)) throw new Error("Duplicate attachment");
          bindings.set(target.hostname, target);
          return target.zoneId;
        },
        async status(target, id) {
          assert.deepEqual(bindings.get(target.hostname), target);
          assert.equal(id, zone);
          if (network.loseProof) dns.clear();
          if (network.unavailable) throw new Error("Timeout");
          return {
            active: network.ready,
            hostnameStatus: "active",
            certificateStatus: network.ready ? "active" : "pending",
            records: [],
          };
        },
        async detach(target, id) {
          assert.equal(id, zone);
          if (network.unavailable) throw new Error("Timeout");
          bindings.delete(target.hostname);
        },
      },
    });
  }

  async function prove(args: string[]) {
    const result = await run(args);
    assert.ok("records" in result);
    const record = result.records[0];
    assert.ok(record);
    dns.add(record.name + " " + record.value);
    return record.value;
  }
  return { run, network, bindings, claims, prove, origins };
}

await test("the owner can resume attachment after a lost status response without routing until the certificate and DNS proof are current", async (context) => {
  const { run, bindings, claims, network, prove } = installation(context);
  const verify = ["verify", hostname];
  await run(attach);
  assert.equal((await run(verify)).status, "ownership-required");
  assert.equal(bindings.size, 0);
  await prove(attach);
  network.unavailable = true;
  await assert.rejects(run(verify), /Timeout/u);
  network.unavailable = false;
  assert.equal((await run(verify)).status, "pending");
  assert.equal(claims.size, 0);
  network.ready = true;
  network.loseProof = true;
  assert.equal((await run(verify)).status, "ownership-required");
  assert.equal(claims.size, 0);
  network.loseProof = false;
  await prove(verify);
  assert.equal((await run(verify)).status, "active");
  assert.equal(claims.get(hostname)?.state, "active");
  assert.deepEqual(bindings.get(hostname), {
    hostname,
    zoneId: zone,
    kind: "worker",
    service: "private-dispatch",
  });
});

await test("provider failure leaves a revoked route and a retryable detach, then reconnection requires fresh DNS proof", async (context) => {
  const { run, bindings, claims, network, prove } = installation(context);
  const first = await prove(attach);
  network.ready = true;
  await run(["verify", hostname]);
  network.unavailable = true;
  await assert.rejects(run(["detach", hostname]), /Timeout/u);
  assert.equal(claims.get(hostname)?.state, "detached");
  assert.ok(bindings.has(hostname));
  await assert.rejects(run(["verify", hostname]), /Retry detach/u);
  network.unavailable = false;
  await run(["detach", hostname]);
  assert.equal(bindings.size, 0);
  await run(attach);
  assert.equal((await run(["verify", hostname])).status, "ownership-required");
  assert.notEqual(await prove(attach), first);
  assert.equal((await run(["verify", hostname])).status, "active");
});

await test("a SaaS alias records a verified primary and uses the configured CNAME", async (context) => {
  const { run, network, prove, claims, bindings, origins } = installation(context);
  const alias = "walks.example.net";
  const args = [
    "attach",
    alias,
    "--zone-id",
    zone,
    "--cname",
    "proxy.example.org",
    "--primary",
    hostname,
  ];
  await assert.rejects(run(args), /active primary/u);
  network.ready = true;
  await prove(attach);
  await run(["verify", hostname]);
  await prove(args);
  await run(["verify", alias]);
  assert.deepEqual([...origins], [hostname]);
  await assert.rejects(run(["detach", hostname]), /Disconnect the alias first/u);
  assert.ok(origins.has(hostname));
  const claim = claims.get(alias);
  assert.deepEqual(claim?.primary, { hostname, generation: claims.get(hostname)?.generation });
  assert.deepEqual(bindings.get(alias), {
    hostname: alias,
    kind: "saas",
    cname: "proxy.example.org",
    service: "private-dispatch",
    zoneId: zone,
    generation: claim?.generation,
  });
});

await test("the owner can retry an Auth origin write and must revoke it before releasing the domain", async (context) => {
  const { run, network, prove, origins, claims, bindings } = installation(context);
  await prove(attach);
  network.ready = true;
  network.databaseOffline = true;
  await assert.rejects(run(["verify", hostname]), /D1 unavailable/u);
  assert.equal(origins.size, 0);
  network.databaseOffline = false;
  assert.equal((await run(["status", hostname])).status, "active");
  assert.ok(origins.has(hostname));
  network.databaseOffline = true;
  await assert.rejects(run(["detach", hostname]), /D1 unavailable/u);
  assert.equal(claims.get(hostname)?.state, "detached");
  assert.ok(bindings.has(hostname));
  network.databaseOffline = false;
  await run(["detach", hostname]);
  assert.equal(origins.size, 0);
});

await test("a revoked owner session cannot complete a pending connection", async (context) => {
  const { run, prove, network, bindings } = installation(context);
  await prove(attach);
  network.role = "publisher";
  await assert.rejects(run(["verify", hostname]), /project owner/u);
  assert.equal(bindings.size, 0);
});

await test("an outdated challenge cannot reclaim a name after another owner has released it", async (context) => {
  const { run, prove, claims, bindings } = installation(context);
  const previous = await prove(attach);
  claims.set(hostname, {
    hostname,
    generation: randomUUID(),
    providerId: "c".repeat(32),
    state: "detached",
    canonical: "private-site-other.operator.workers.dev",
    owner: "someone-else",
    project: "other",
    environment: "production",
  });
  await assert.rejects(run(["verify", hostname]), /domain moved/u);
  assert.equal(bindings.size, 0);
  await run(["detach", hostname]);
  assert.notEqual(await prove(attach), previous);
});

await test("disconnecting an unconfirmed binding revokes it before a fresh proof can be issued", async (context) => {
  const { run, prove, claims, bindings } = installation(context);
  const proof = await prove(attach);
  assert.equal((await run(["verify", hostname])).status, "pending");
  await run(["detach", hostname]);
  assert.equal(claims.get(hostname)?.state, "detached");
  assert.equal(bindings.has(hostname), false);
  assert.notEqual(await prove(attach), proof);
});
