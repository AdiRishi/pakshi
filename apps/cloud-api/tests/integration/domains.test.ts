import { createControl } from "@repo/cloud-client";
import type { Project } from "@repo/cloud-contract";
import { routeKey, workerName } from "@repo/domains";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import control from "../../src/index.ts";

const walks: Project = {
  project: "walks",
  owner: "lee",
  grants: [{ operator: "sam", role: "publisher" }],
  environment: "production",
  accessDigest: "a".repeat(64),
};
const tours: Project = {
  ...walks,
  project: "tours",
  owner: "kim",
  grants: [],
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
    SITE_ADDRESS: "*.club.example",
    CONTROL: { operators, projects: [walks, tours] },
    ACTIVATION_TOKEN: "host",
    RELEASES: env.RELEASES,
    DRAFT_PREVIEWS: env.DRAFT_PREVIEWS,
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

async function publish(target: Project) {
  const route = {
    project: target.project,
    environment: target.environment,
    accessDigest: target.accessDigest,
    deployment: 1,
    buildId: "b".repeat(64),
    site: workerName(target.project, "site", "0".repeat(12)),
    runtime: workerName(target.project, "runtime", "0".repeat(12)),
  };
  await env.RELEASES.put(routeKey(target.project), JSON.stringify(route));
}

const hostname = "www.walks.example.com";
const change = {
  action: "activate",
  hostname,
  providerId: crypto.randomUUID(),
  generation: crypto.randomUUID(),
} as const;

it("connects a domain only for the project's owner with the host's approval", async () => {
  await publish(walks);
  await expect(publisher.setDomain("walks", change, "host")).rejects.toMatchObject({ status: 403 });
  await expect(owner.setDomain("walks", change, "fake")).rejects.toMatchObject({ status: 403 });
  expect(await owner.readDomain("walks", hostname, "host")).toBeNull();
});

it("never connects another project's own address as a custom domain", async () => {
  await publish(walks);
  const taken = { ...change, hostname: "tours.club.example" };
  await expect(owner.setDomain("walks", taken, "host")).rejects.toMatchObject({ status: 409 });
});

it("gives a connected domain to another project only after its owner detaches it", async () => {
  await publish(walks);
  await publish(tours);
  await owner.setDomain("walks", change, "host");
  expect(await owner.domains("walks")).toEqual([hostname]);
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
  expect(assigned).toMatchObject({ state: "active", project: "tours" });
  expect([await owner.domains("walks"), await other.domains("tours")]).toEqual([[], [hostname]]);
  await expect(owner.setDomain("walks", detach, "host")).rejects.toMatchObject({ status: 409 });
});
