import { readDomain } from "@repo/domains";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { installed } from "../cloud.ts";

const hostname = "www.walks.example.org";
async function projects() {
  const cloud = await installed();
  for (const project of ["walks", "tours"])
    await cloud.create(project, await cloud.join(project + "@example.com"));
  return cloud.deployment();
}

it("never connects another project's own address as a custom domain", async () => {
  const control = await projects();
  await expect(control.claimDomain("walks", "tours.example.com")).rejects.toMatchObject({
    status: 400,
  });
});

it("gives a connected domain to another project only after its own project lets go", async () => {
  const control = await projects();
  await control.claimDomain("walks", hostname);
  await control.claimDomain("walks", hostname);
  await expect(control.claimDomain("tours", hostname)).rejects.toMatchObject({ status: 409 });
  await control.releaseDomain("tours", hostname);
  expect(await control.domains("walks")).toEqual([hostname]);
  expect(await readDomain(env.RELEASES, hostname)).toBe("walks");
  await control.releaseDomain("walks", hostname);
  expect(await readDomain(env.RELEASES, hostname)).toBeNull();
  await control.claimDomain("tours", hostname);
  expect([await control.domains("walks"), await control.domains("tours")]).toEqual([
    [],
    [hostname],
  ]);
});
