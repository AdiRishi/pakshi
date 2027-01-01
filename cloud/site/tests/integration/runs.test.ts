import { AsyncLocalStorage } from "node:async_hooks";

import { env } from "cloudflare:workers";
import { expect, it, onTestFinished } from "vitest";

import { openInstallation as overview } from "../../src/pages/installation";
import { readReleases } from "../../src/pages/site";
import { saveSecrets } from "../../src/projects/secrets";
import { takeOffline } from "../../src/projects/wanted";
import { before, intercept, invite, join, local, loseStart, openInstallation } from "../cloud";

it("reports an unconfirmed start and recovers the first deployment without another upload", async () => {
  const lake = await invite("waiting-lake");
  loseStart();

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
  expect(working).toEqual(expect.any(String));
  expect(working).not.toMatch(/release \d/iu);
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
    cloud.project.deploy({ params: kate.params, payload: kate.saved(build, commit) }),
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
  const { visitor: ada } = await openInstallation();
  intercept(({ url }) => (url.includes(build) ? new Response(null, { status: 404 }) : undefined));
  await mona.bringBack();

  expect(await mona.status()).toMatchObject({ live: null, working: null });
  const { troubled } = await ada.run(() => overview());
  expect(troubled).toContainEqual({
    name: "mona-site",
    trouble: expect.stringContaining("build"),
    isWorking: false,
  });
});

it("recovers a missed pause and clears the administrator's alert after the provider recovers", async () => {
  const nina = await invite("nina");
  const { visitor: ada } = await openInstallation();
  const trouble = async () =>
    (await ada.run(() => overview())).troubled.find(({ name }) => name === nina.params.project);
  await nina.deploy("one");
  loseStart();
  await nina.takeOffline();
  expect(await nina.page()).toBe("one");
  await local.advance("7 minutes");
  expect(await nina.page()).toBeNull();

  const recover = intercept(({ url }) =>
    new URL(url).hostname === "api.cloudflare.com"
      ? Response.json({ success: false, errors: [{ code: 10000, message: "No" }] }, { status: 403 })
      : undefined,
  );
  await nina.bringBack();
  expect(await trouble()).toMatchObject({ trouble: expect.any(String), isWorking: true });
  recover();
  await local.advance("2 minutes");
  expect(await nina.page()).toBe("one");
  expect(await trouble()).toBeUndefined();
});

it("takes a project offline with a reason, and lets nobody deploy it", async () => {
  const omar = await invite("omar");
  await omar.deploy("one");
  await omar.takeOffline("Checking the price list");
  expect((await omar.status()).takenOffline).toMatchObject({
    why: "Checking the price list",
    by: "omar@example.com",
  });
  expect(await omar.page()).toBeNull();
  await expect(omar.deploy("two")).rejects.toThrow("was taken offline");
  await omar.bringBack();
  expect(await omar.page()).toBe("one");
});

it("keeps the live release after a refused rollback and lets staff retry after repair", async () => {
  const tea = await invite("lotus");
  const strict = await tea.deploy("one");
  const shared = await tea.deploy("two");
  let repaired = false;
  const refused = "Two tickets share a code. Give them distinct codes by ID.";
  intercept(async (request) => {
    if (!repaired && request.url.endsWith("/deploy/activate") && (await tea.page()) === "one")
      return Response.json({ refused }, { status: 422 });
    return undefined;
  });
  const rollback = async (release: number) => {
    await tea.ask((cloud) => cloud.project.rollBack({ params: tea.params, payload: { release } }));
    await local.advance("0 minutes");
  };
  await rollback(1);
  expect(await tea.page()).toBe("two");
  const status = await tea.status();
  expect(status.live).toMatchObject({ build: shared, release: 2 });
  expect(status.refused).toMatchObject({ build: strict, reason: expect.stringContaining(refused) });
  expect(status.refused?.reason).toContain(strict);
  expect(status.earlier).toMatchObject([{ release: 1 }]);

  repaired = true;
  await local.advance("2 minutes");
  await rollback(1);
  expect(await tea.page()).toBe("one");
  expect(await tea.status()).toMatchObject({ live: { build: strict, release: 3 }, refused: null });
});

it("keeps the selected preview on the right project when the engine calls back outside the console context", async () => {
  const tea = await invite("new-context");
  const elsewhere = AsyncLocalStorage.snapshot();
  const { ENGINE } = env;
  onTestFinished(() => void Object.assign(env, { ENGINE }));
  const putPreview: typeof ENGINE.putPreview = (project, wanted, callbacks) =>
    elsewhere(() => ENGINE.putPreview(project, wanted, callbacks));
  Object.assign(env, { ENGINE: { ...ENGINE, putPreview } });

  const { ask, params } = tea;
  const build = await tea.upload("one");
  const { address, id } = await ask((cloud) =>
    cloud.project.preview({ params, payload: { build } }),
  );
  expect(await tea.status()).toMatchObject({ previews: [{ id, build, address }], live: null });
  expect((await fetch(address)).ok).toBe(true);
});

it("keeps deployment progress and records one release when the workflow start reply is lost", async () => {
  const tea = await invite("lost-reply");
  const build = await tea.upload("one");
  const recover = intercept(({ url }) =>
    new URL(url).hostname === "api.cloudflare.com" && !url.includes("/artifacts/")
      ? Response.json(
          { success: false, errors: [{ code: 10000, message: "Unavailable" }] },
          { status: 503, headers: { "Retry-After": "120" } },
        )
      : undefined,
  );
  loseStart(() => local.advance("0 minutes"));
  await tea.want(build);
  expect((await tea.status()).working).toContain("Cloudflare");
  recover();
  await local.advance("1 minute");
  await expect.poll(tea.status).toMatchObject({ live: { build, release: 1 }, working: null });
  await local.advance("7 minutes");
  expect(await tea.page()).toBe("one");
  const { items } = await tea.visitor.run(() => readReleases({ name: tea.params.project }));
  expect(items).toMatchObject([{ number: 1, build }]);
});

it("doesn't go on with a deployment that was stopped while a colleague set its secret", async () => {
  const { remove } = await openInstallation();
  const owner = await invite("while");
  await owner.deploy("one");
  const ann = await join(owner, "ann.s@example.com", "member", ["releases.deploy"]);
  const build = await owner.upload("shop");
  await ann.ask((cloud) =>
    cloud.project.deploy({ params: owner.params, payload: owner.saved(build) }),
  );
  await local.advance("0 minutes");
  expect((await owner.status()).refused?.reason).toContain("WEATHER_KEY");
  const project = await owner.opened();
  before("/secrets", () => remove(ann.id));
  const secret = { name: "WEATHER_KEY", value: "x", reader: "site" } as const;
  await owner.visitor.run(() => saveSecrets(project, [secret]));
  await local.advance("6 minutes");
  expect(await owner.ask((cloud) => cloud.secrets.list({ params: owner.params }))).toMatchObject({
    site: ["WEATHER_KEY"],
  });
  expect(await owner.page()).toBe("one");
});
