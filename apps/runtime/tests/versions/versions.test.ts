import type { SiteDefinition } from "@repo/definition";
import { exports } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { openDeployer } from "../integration/deployer.ts";
import { siteOf } from "../support/studio.ts";

it("lets a deployment use the next version while visitors get the one before, and switches both ways", async () => {
  const { get, post } = await openDeployer();
  const answering = async (headers = {}) => {
    const about = await get("/deploy/backup", headers);
    return (await about.json<{ version: string }>()).version;
  };
  const switchTo = (to: string) => post("/deploy/runtime", JSON.stringify({ to }));

  expect(await answering()).toBe("before");
  expect(await answering({ "Pakshi-Version": "next" })).toBe("next");
  expect((await get("/deploy/backup", { "Pakshi-Version": "other" })).status).toBe(404);

  await switchTo("next");
  expect(await answering()).toBe("next");
  expect(await answering({ "Pakshi-Version": "before" })).toBe("before");
  await switchTo("before");
  expect(await answering()).toBe("before");
  expect((await switchTo("other")).status).toBe(422);
});

it("gives a new release the version that prepared it, and the others the one before until all have it", async () => {
  const { post } = await openDeployer();
  const send = async (path: string, body: SiteDefinition | { release: number }, headers = {}) => {
    const answer = await post(path, JSON.stringify(body), headers);
    expect(answer.status).toBe(200);
    return answer.json<{ release: number }>();
  };
  const versionFor = async (release: number, path = "/pakshi/anything") => {
    const site = exports.default({ props: { door: "site", release } });
    return (await site.fetch(`https://site.example${path}`)).headers.get("Answered-By");
  };
  const first = await send("/deploy/prepare", siteOf({}));
  await send("/deploy/activate", first);

  const next = { "Pakshi-Version": "next" };
  const second = await send("/deploy/prepare", siteOf({}), next);
  expect(await versionFor(first.release)).toBe("before");
  expect(await versionFor(second.release)).toBe("next");

  await send("/deploy/activate", second, next);
  const studio = await exports.default.fetch("https://studio.example/studio/");
  expect(studio.headers.get("Answered-By")).toBe("next");
  // Some of Cloudflare's servers still have the first one for up to a minute.
  expect(await versionFor(first.release)).toBe("before");
  // A rollback asks this, and the first one would have to work with the live version.
  expect(await versionFor(first.release, "/pakshi/release")).toBe("next");
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3 * 60_000);
  expect(await versionFor(first.release)).toBe("next");
  expect(await versionFor(second.release)).toBe("next");
});
