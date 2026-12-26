import { expect, it, onTestFinished, vi } from "vitest";

import { site } from "../src/site";
import { before, invite, local } from "./cloud";

it("goes back to the release that visitors have, also if nobody had written it down", async () => {
  const kate = await invite("kate");
  await kate.deploy("one");
  const broken = await kate.upload("broken");
  // The run of the second build has given it to visitors, and hears then that it isn't wanted.
  before("/deploy/activate", () => kate.want(broken));
  await kate.deploy("two");
  await local.advance("3 minutes");

  expect(await kate.page()).toBe("two");
  const status = await kate.status();
  expect(status).toMatchObject({ live: { release: 2 }, working: null, refused: { build: broken } });
  expect(status.earlier.map(({ release }) => release)).toEqual([1]);
});

it("puts a newer build online soon after the run before it has stopped", async () => {
  const ottilie = await invite("ottilie");
  const newer = await ottilie.upload("two");
  before("/deploy/prepare", () => ottilie.want(newer));
  await ottilie.deploy("one");
  await local.advance("0.5 minutes");
  expect(await ottilie.page()).toBe("two");
});

it("brings a site back after a suspension, also if what was wanted is refused", async () => {
  const lars = await invite("lars");
  await lars.deploy("one");
  await lars.want(await lars.upload("broken"));
  await local.press("projects", "suspend", lars.projectId);
  await local.advance("3 minutes");
  expect(await lars.page()).toBeNull();

  await local.press("projects", "bring-back", lars.projectId);
  await local.advance("0 minutes");
  expect(await lars.page()).toBe("one");
  expect(await lars.status()).toMatchObject({
    working: null,
    refused: { reason: expect.stringContaining("page") },
  });
});

it("tells the operator when a site can't come back after a suspension", async () => {
  const mona = await invite("mona");
  const build = await mona.deploy("one");
  await local.press("projects", "suspend", mona.projectId);
  const works = globalThis.fetch;
  onTestFinished(() => void vi.stubGlobal("fetch", works));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) =>
    new Request(input).url.includes(build)
      ? new Response(null, { status: 404 })
      : works(input, init),
  );
  await local.press("projects", "bring-back", mona.projectId);

  expect(await mona.status()).toMatchObject({ live: null, working: null });
  const project = await mona.visitor.run(() =>
    site.system.data.projects.get({ id: mona.projectId }),
  );
  expect(project?.trouble).toContain("no longer has the build");
});

it("starts a run again that died, and tells the operator what the platform failed at", async () => {
  const nina = await invite("nina");
  const build = await nina.deploy("one");
  // As it is when the Worker stops right after a deployment was written down.
  await nina.visitor.run(async () => {
    const { id } = await site.system.data.builds.upsert(
      { projectId: nina.projectId, hash: build },
      { deployedBy: nina.accountId, deployedAt: site.now() },
    );
    await site.system.data.projects.update(nina.projectId, {
      wantedBuildId: id,
      suspended: true,
      run: "died",
      progressAt: site.now(),
    });
  });
  expect(await nina.page()).toBe("one");
  await local.advance("7 minutes");
  expect(await nina.page()).toBeNull();

  const works = globalThis.fetch;
  onTestFinished(() => void vi.stubGlobal("fetch", works));
  vi.stubGlobal("fetch", async () =>
    Response.json({ success: false, errors: [{ code: 10000, message: "No" }] }, { status: 403 }),
  );
  await local.press("projects", "bring-back", nina.projectId);
  const readTrouble = () =>
    nina.visitor.run(
      async () => (await site.system.data.projects.get({ id: nina.projectId }))?.trouble,
    );
  expect(await readTrouble()).toEqual(expect.any(String));
  vi.stubGlobal("fetch", works);
  await local.advance("2 minutes");
  expect(await nina.page()).toBe("one");
  expect(await readTrouble()).toBeNull();
});

it("takes a suspended project offline, and lets nobody deploy it", async () => {
  const omar = await invite("omar");
  await omar.deploy("one");
  await local.press("projects", "suspend", omar.projectId);
  expect(await omar.page()).toBeNull();
  await expect(omar.deploy("two")).rejects.toThrow("suspended");
  await local.press("projects", "bring-back", omar.projectId);
  expect(await omar.page()).toBe("one");
});
