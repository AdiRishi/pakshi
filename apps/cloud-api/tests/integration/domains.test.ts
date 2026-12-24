import { routeKey, workerName } from "@repo/domains";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { installed } from "../cloud.ts";

const hostname = "www.walks.example.org";
const change = {
  action: "activate",
  hostname,
  providerId: crypto.randomUUID(),
  generation: crypto.randomUUID(),
} as const;

/** Two live projects of different people. */
async function projects() {
  const cloud = await installed();
  for (const project of ["walks", "tours"]) {
    await cloud.create(project, await cloud.join(project + "@example.com"));
    const route = {
      project,
      deployment: 1,
      buildId: "b".repeat(64),
      site: workerName(project, "site", "0".repeat(12)),
      runtime: workerName(project, "runtime", "0".repeat(12)),
    };
    await env.RELEASES.put(routeKey(project), JSON.stringify(route));
  }
  return cloud.deployment();
}

it("never connects another project's own address as a custom domain", async () => {
  const control = await projects();
  const taken = { ...change, hostname: "tours.example.com" };
  await expect(control.setDomain("walks", taken)).rejects.toMatchObject({ status: 409 });
});

it("gives a connected domain to another project only after its own project detaches it", async () => {
  const control = await projects();
  await control.setDomain("walks", change);
  expect(await control.domains("walks")).toEqual([hostname]);
  const detach = { ...change, action: "detach" } as const;
  await expect(control.readDomain("tours", hostname)).rejects.toMatchObject({ status: 409 });
  await expect(control.setDomain("tours", detach)).rejects.toMatchObject({ status: 409 });
  await control.setDomain("walks", detach);
  expect(await control.readDomain("tours", hostname)).toEqual({
    state: "detached",
    generation: change.generation,
  });
  const fresh = { ...change, generation: crypto.randomUUID(), providerId: crypto.randomUUID() };
  await expect(control.setDomain("tours", fresh)).rejects.toMatchObject({ status: 409 });
  const assigned = await control.setDomain("tours", {
    ...fresh,
    previousGeneration: change.generation,
  });
  expect(assigned).toMatchObject({ state: "active", project: "tours" });
  expect([await control.domains("walks"), await control.domains("tours")]).toEqual([
    [],
    [hostname],
  ]);
  await expect(control.setDomain("walks", detach)).rejects.toMatchObject({ status: 409 });
});
