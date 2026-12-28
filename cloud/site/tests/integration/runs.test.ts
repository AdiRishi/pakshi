import { env } from "cloudflare:workers";
import type { SiteBindings } from "pakshi/worker";
import { assert, expect, it, onTestFinished, vi } from "vitest";

import { readReleases } from "../../src/pages/site";
import { takeOffline } from "../../src/projects/wanted";
import { site } from "../../src/site";
import { before, invite, local } from "../cloud";

it("reports an unconfirmed start and recovers the first deployment without another upload", async () => {
  const lake = await invite("waiting-lake");
  const { WORKFLOWS }: typeof env & Pick<SiteBindings, "WORKFLOWS"> = env;
  assert.isDefined(WORKFLOWS);
  const start = vi.spyOn(WORKFLOWS, "createBatch").mockRejectedValueOnce(new Error("No reply"));
  onTestFinished(() => start.mockRestore());

  const build = await lake.deploy("one");
  expect(await lake.status()).toMatchObject({
    live: null,
    working: expect.stringMatching(/confirm.*start.*again/iu),
    refused: null,
  });
  await local.advance("7 minutes");
  expect(await lake.status()).toMatchObject({ live: { build, release: 1 }, working: null });
  expect(await lake.page()).toBe("one");
});

it("keeps the Runtime's private release number out of deployment progress", async () => {
  const lila = await invite("lila");
  await lila.deploy("one");
  const build = await lila.upload("two");
  await lila.ask((cloud) => cloud.project.preview({ params: lila.params, payload: { build } }));
  let working: string | null = null;
  before("/deploy/activate", async () => {
    working = (await lila.status()).working;
  });
  await lila.want(build);
  await local.advance("0 minutes");
  expect(working).toBe("Making the release live");
  expect((await lila.status()).live?.release).toBe(2);
});

it("goes back to the release that visitors have, also if nobody had written it down", async () => {
  const kate = await invite("kate");
  await kate.deploy("one");
  const broken = await kate.upload("broken");
  // The run of the second build has given it to visitors, and hears then that it isn't wanted.
  before("/deploy/activate", () => kate.want(broken));
  const build = await kate.upload("two");
  const commit = "b".repeat(40);
  await kate.ask((cloud) =>
    cloud.project.deploy({ params: kate.params, payload: { build, commit } }),
  );
  await local.advance("3 minutes");

  expect(await kate.page()).toBe("two");
  const status = await kate.status();
  expect(status).toMatchObject({ live: { release: 2 }, working: null, refused: { build: broken } });
  expect(status.earlier.map(({ release }) => release)).toEqual([1]);
  const source = () =>
    kate.ask((cloud) => cloud.source.find({ params: kate.params, payload: { release: 2 } }));
  expect(await source()).toEqual({ commit, release: 2, isLive: true });
  const { items } = await kate.visitor.run(() =>
    readReleases({ name: kate.params.project, cursor: null }),
  );
  expect(items[0]).toMatchObject({ number: 2, by: "kate@example.com" });
  await kate.takeOffline();
  expect(await source()).toEqual({ commit, release: 2, isLive: true });
});

it("puts a newer build online soon after the run before it has stopped", async () => {
  const ottilie = await invite("ottilie");
  const newer = await ottilie.upload("two");
  before("/deploy/prepare", () => ottilie.want(newer));
  await ottilie.deploy("one");
  await local.advance("0.5 minutes");
  expect(await ottilie.page()).toBe("two");
});

it("brings a site back after it was offline, also if what was wanted is refused", async () => {
  const lars = await invite("lars");
  await lars.deploy("one");
  const broken = await lars.upload("broken");
  const project = await lars.opened();
  before("/deploy/prepare", () => takeOffline(project, ""));
  await lars.want(broken);
  await local.advance("3 minutes");
  expect(await lars.page()).toBeNull();

  await lars.bringBack();
  await local.advance("0 minutes");
  expect(await lars.page()).toBe("one");
  expect(await lars.status()).toMatchObject({
    working: null,
    refused: { reason: expect.stringContaining("page") },
  });
});

it("tells an administrator when a site can't come back after it was offline", async () => {
  const mona = await invite("mona");
  const build = await mona.deploy("one");
  await mona.takeOffline();
  const works = globalThis.fetch;
  onTestFinished(() => void vi.stubGlobal("fetch", works));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) =>
    new Request(input).url.includes(build)
      ? new Response(null, { status: 404 })
      : works(input, init),
  );
  await mona.bringBack();

  expect(await mona.status()).toMatchObject({ live: null, working: null });
  const project = await mona.visitor.run(() =>
    site.system.data.projects.get({ id: mona.projectId }),
  );
  expect(project?.trouble).toContain("no longer has the build");
});

it("starts a run again that died, and tells an administrator what the platform failed at", async () => {
  const nina = await invite("nina");
  const build = await nina.deploy("one");
  // As it is when the Worker stops right after a deployment was written down.
  await nina.visitor.run(async () => {
    const { id } = await site.system.data.builds.upsert(
      { projectId: nina.projectId, hash: build, source: "unavailable" },
      { deployedBy: nina.accountId, deployedAt: site.now() },
    );
    await site.system.data.projects.update(nina.projectId, {
      wantedBuildId: id,
      takenOffline: true,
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
  await nina.bringBack();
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

it("takes a project offline with a reason, and lets nobody deploy it", async () => {
  const omar = await invite("omar");
  await omar.deploy("one");
  await omar.takeOffline();
  expect(await omar.page()).toBeNull();
  await expect(omar.deploy("two")).rejects.toThrow("was taken offline");
  await omar.bringBack();
  expect(await omar.page()).toBe("one");
});

it("identifies a rollback that switched pages but failed activation and offers a way back", async () => {
  const tea = await invite("lotus");
  const strict = await tea.deploy("one");
  const shared = await tea.deploy("two");
  const refused = "Two tickets share a code. Give them distinct codes by ID.";
  const send = globalThis.fetch;
  onTestFinished(() => void vi.stubGlobal("fetch", send));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/deploy/activate") && (await tea.page()) === "one")
      return Response.json({ refused }, { status: 422 });
    return send(request);
  });
  const rollback = async (release: number) => {
    await tea.ask((cloud) => cloud.project.rollBack({ params: tea.params, payload: { release } }));
    await local.advance("0 minutes");
  };
  await rollback(1);
  expect(await tea.page()).toBe("one");
  const status = await tea.status();
  expect(status.live).toMatchObject({ build: strict, release: 3 });
  expect(status.refused).toMatchObject({ build: strict, reason: expect.stringContaining(refused) });
  expect(status.refused?.reason).toContain(strict);
  expect(status.refused?.reason).toContain("pakshi rollback");
  expect(status.earlier).toMatchObject([{ release: 2 }]);

  await local.advance("2 minutes");
  await rollback(2);
  expect(await tea.page()).toBe("two");
  expect(await tea.status()).toMatchObject({ live: { build: shared }, refused: null });
});
