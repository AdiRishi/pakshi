import { createControl } from "@repo/cloud-client";
import type { Project } from "@repo/cloud-contract";
import { routeKey, runtimeName, siteName } from "@repo/domains";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import control from "../../src/index.ts";

const walks: Project = {
  project: "walks",
  hostname: "walks.host.workers.dev",
  owner: "lee",
  grants: [{ operator: "sam", role: "publisher" }],
  environment: "production",
  accessDigest: "a".repeat(64),
};
const tours: Project = {
  ...walks,
  project: "tours",
  hostname: "tours.host.workers.dev",
  owner: "kim",
  grants: [],
};
const preview: Project = {
  ...walks,
  project: "draft",
  hostname: "draft.host.workers.dev",
  environment: "preview",
  expiresAt: 4102444800000,
};
const operators = await Promise.all(
  ["lee", "sam", "kim"].map(async (id) => {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id));
    return { id, tokenHash: new Uint8Array(hash).toHex() };
  }),
);
const namespace = {
  get(): never {
    throw new Error("No Worker deployed");
  },
};
function send(request: Request) {
  return control.fetch(request, {
    INSTALLATION: "club",
    CONTROL: { operators, projects: [walks, tours, preview] },
    ACTIVATION_TOKEN: "host",
    RELEASES: env.RELEASES,
    DRAFT_PREVIEWS: env.DRAFT_PREVIEWS,
    PRODUCTION_WORKFLOW_CODE: env.PRODUCTION_WORKFLOW_CODE,
    PREVIEW_WORKFLOW_CODE: env.PREVIEW_WORKFLOW_CODE,
    STAFF_DB: env.STAFF_DB,
    STAFF_ORIGIN: "https://control",
    STAFF_SECRET: "test-staff-secret-2df409ba26fd49188c71c55e",
    STAFF_TOKENS: "{}",
    PRODUCTION_SITES: namespace,
    PREVIEW_SITES: namespace,
    PRODUCTION_RUNTIMES: namespace,
    PREVIEW_RUNTIMES: namespace,
  });
}
const owner = createControl("https://control", "lee", send);
const publisher = createControl("https://control", "sam", send);
const other = createControl("https://control", "kim", send);

async function publish(target: Project, deployment = 1) {
  const route = {
    project: target.project,
    owner: target.owner,
    hostname: target.hostname,
    environment: target.environment,
    accessDigest: target.accessDigest,
    expiresAt: target.expiresAt,
    deployment,
    attempt: crypto.randomUUID(),
    buildId: "b".repeat(64),
    installationBuild: "b".repeat(64),
    schema: "c".repeat(64),
    activatedBy: target.owner,
    runtime: runtimeName(target),
  };
  await env.RELEASES.put(
    routeKey(target.hostname),
    JSON.stringify({ ...route, site: siteName(route) }),
  );
}

const hostname = "www.walks.example.com";
const change = {
  action: "activate",
  hostname,
  providerId: crypto.randomUUID(),
  generation: crypto.randomUUID(),
} as const;

it("requires host approval and project ownership even for the domain preflight", async () => {
  await publish(walks);
  await expect(publisher.readDomain("walks", hostname, "host")).rejects.toMatchObject({
    status: 403,
  });
  await expect(publisher.setDomain("walks", change, "host")).rejects.toMatchObject({ status: 403 });
  await expect(owner.readDomain("walks", hostname, "")).rejects.toMatchObject({ status: 403 });
  await expect(owner.setDomain("walks", change, "fake")).rejects.toMatchObject({ status: 403 });
  expect(await owner.readDomain("walks", hostname, "host")).toBeNull();
});

it("only connects domains to live production sites", async () => {
  await publish(preview);
  await expect(owner.setDomain("draft", change, "host")).rejects.toMatchObject({ status: 403 });
  await expect(owner.setDomain("walks", change, "host")).rejects.toMatchObject({ status: 409 });
});

it("rejects a request to mutate a different hostname or supply the target project", async () => {
  await publish(walks);
  for (const body of [
    { ...change, hostname: "other.example.com" },
    { ...change, project: "tours" },
  ]) {
    const result = await send(
      new Request("https://control/projects/walks/domains/" + hostname, {
        method: "PUT",
        headers: { Authorization: "Bearer lee", "X-Pakshi-Activation": "host" },
        body: JSON.stringify(body),
      }),
    );
    expect(result.status).toBe(400);
  }
  expect(await owner.readDomain("walks", hostname, "host")).toBeNull();
});

it("keeps a hostname assigned to the project when a release replaces the site", async () => {
  await publish(walks);
  await owner.setDomain("walks", change, "host");
  await publish(walks, 2);
  expect(await owner.readDomain("walks", hostname, "host")).toMatchObject({
    state: "active",
    project: "walks",
    canonical: "walks.host.workers.dev",
    generation: change.generation,
  });
});

it("protects an active domain and exposes only the generation needed for reassignment", async () => {
  await publish(walks);
  await publish(tours);
  await owner.setDomain("walks", change, "host");
  const detach = { ...change, action: "detach" } as const;
  await expect(other.readDomain("tours", hostname, "host")).rejects.toMatchObject({ status: 409 });
  await expect(other.setDomain("tours", detach, "host")).rejects.toMatchObject({ status: 409 });
  await owner.setDomain("walks", detach, "host");
  expect(await other.readDomain("tours", hostname, "host")).toEqual({
    state: "detached",
    generation: change.generation,
  });
  const fresh = { ...change, generation: crypto.randomUUID(), providerId: crypto.randomUUID() };
  await expect(other.setDomain("tours", fresh, "host")).rejects.toMatchObject({ status: 409 });
  const assigned = await other.setDomain(
    "tours",
    { ...fresh, previousGeneration: change.generation },
    "host",
  );
  expect(assigned).toMatchObject({ state: "active", owner: "kim", project: "tours" });
  await expect(owner.setDomain("walks", detach, "host")).rejects.toMatchObject({ status: 409 });
});
