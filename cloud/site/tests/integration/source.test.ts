import { expect, it } from "vitest";

import { goBack, openSite, publishPreview } from "../../src/pages/site";
import {
  firstRelease,
  intercept,
  invite,
  local,
  loseStart,
  repeatLastPair,
  showBuild,
} from "../cloud";

it("keeps the original source for each release when deployments reuse identical files", async () => {
  const pete = await invite("pete");
  const { params, ask } = pete;
  const deploy = async (page: "one" | "two", commit: string) => {
    const build = await pete.upload(page);
    const payload = pete.saved(build, commit);
    await ask((cloud) => cloud.project.deploy({ params, payload }));
    await local.advance("0 minutes");
  };
  const find = (release: number | null) =>
    ask((cloud) => cloud.source.find({ params, payload: { release } }));

  await expect(find(null)).rejects.toThrow("isn't online yet");
  const first = "a".repeat(40);
  await deploy("one", first);
  await deploy("two", "d".repeat(40));
  expect(await find(1)).toEqual({ release: 1, isLive: false, commit: first });
  expect(await find(null)).toEqual({ release: 2, isLive: true, commit: "d".repeat(40) });
  // It takes three deployments a minute.
  await local.advance("2 minutes");
  await deploy("two", "b".repeat(40));
  await deploy("two", "c".repeat(40));
  await deploy("two", "c".repeat(40));
  expect(await find(2)).toEqual({ release: 2, isLive: false, commit: "d".repeat(40) });
  expect(await find(3)).toEqual({ release: 3, isLive: false, commit: "b".repeat(40) });
  expect(await find(null)).toEqual({ release: 4, isLive: true, commit: "c".repeat(40) });
  await expect(find(7)).rejects.toThrow("has no release 7");
});

it("promotes the reviewed source after another preview reuses its files", async () => {
  const sana = await invite("sana");
  const { ask, params, upload, visitor } = sana;
  await sana.deploy("one");
  const build = await upload("two");
  const preview = (commit: string) =>
    ask((cloud) => cloud.project.preview({ params, payload: sana.saved(build, commit) }));
  const name = params.project;
  const approved = "a".repeat(40);
  await preview(approved);
  const reviewed = await visitor.run(() => openSite({ name }));
  const [first] = reviewed.previews;
  if (!first) throw new Error("No preview to publish.");
  await preview("b".repeat(40));
  await visitor.run(() => publishPreview({ name, id: first.id, replaces: 1 }));
  await local.advance("0 minutes");
  expect(await ask((cloud) => cloud.source.find({ params, payload: { release: 2 } }))).toEqual({
    commit: approved,
    release: 2,
    isLive: true,
  });
});

it("skips identical files on default rollback but allows an explicit source revision", async () => {
  const shop = await invite("shop");
  const { ask, params } = shop;
  await shop.deploy("one");
  const build = await shop.upload("two");
  const first = "a".repeat(40);
  for (const commit of [first, "b".repeat(40)]) {
    await ask((cloud) => cloud.project.deploy({ params, payload: shop.saved(build, commit) }));
    await local.advance("0 minutes");
  }
  await repeatLastPair(shop, 3);
  await local.advance("2 minutes");
  const rollBack = (release: number | null) =>
    ask((cloud) => cloud.project.rollBack({ params, payload: { release } }));
  expect(await rollBack(null)).toMatchObject({ from: 303, release: 1 });
  await local.advance("0 minutes");
  expect(await shop.page()).toBe("one");
  await rollBack(2);
  await local.advance("0 minutes");
  expect(
    await ask((cloud) => cloud.source.find({ params, payload: { release: null } })),
  ).toMatchObject({ commit: first });
});

it("restores the retained release selected on an older page of history", async () => {
  const tea = await invite("long-history");
  const { ask, params, visitor } = tea;
  const name = params.project;
  const build = await tea.upload("one");
  const commit = "a".repeat(40);
  await ask((cloud) => cloud.project.deploy({ params, payload: tea.saved(build, commit) }));
  await local.advance("0 minutes");
  await tea.deploy("two");
  await repeatLastPair(tea, 2);

  expect(await firstRelease(tea)).toMatchObject({ number: 1, canComeBack: true, commit });
  const source = () => ask((cloud) => cloud.source.find({ params, payload: { release: 1 } }));
  expect(await source()).toEqual({ release: 1, commit, isLive: false });
  expect(await visitor.run(() => goBack({ name, release: 1, replaces: 302 }))).toMatchObject({
    ok: true,
  });
  await local.advance("0 minutes");
  expect(await tea.page()).toBe("one");
  expect(await tea.status()).toMatchObject({ live: { release: 303, build } });
  expect(await source()).toEqual({ release: 1, commit, isLive: false });
});

it("keeps the current site online when a deployment has no confirmed source", async () => {
  const shop = await invite("bakery");
  await shop.deploy("one");
  const { ask, params } = shop;
  const build = await shop.upload("two");
  const attempt = (commit?: string) =>
    ask((cloud) => cloud.project.deploy({ params, payload: { build, ...(commit && { commit }) } }));
  await expect(attempt()).rejects.toThrow(/source.*again/iu);
  await expect(attempt("f".repeat(40))).rejects.toThrow(/source.*again/iu);
  await local.advance("0 minutes");
  expect(await shop.page()).toBe("one");
  expect((await shop.status()).live?.release).toBe(1);
});

it("keeps a preview open without publishing it or saving secrets when its source is missing or mismatched", async () => {
  const shop = await invite("review");
  const { ask, params, visitor } = shop;
  const first = await shop.deploy("one");
  const build = await shop.upload("shop");
  for (const payload of [{ build }, { build, commit: shop.saved(first).commit }]) {
    const { id, address } = await ask((cloud) => cloud.project.preview({ params, payload }));
    const result = await visitor.run(() =>
      publishPreview({
        name: params.project,
        id,
        replaces: 1,
        secrets: [{ name: "WEATHER_KEY", value: "sunny", reader: "site" }],
      }),
    );
    expect(result).toMatchObject({
      ok: false,
      message: expect.stringMatching(/source.*preview again/iu),
    });
    expect((await fetch(address)).ok).toBe(true);
  }
  expect(await ask((cloud) => cloud.secrets.list({ params }))).toMatchObject({ site: [] });
  expect(await shop.page()).toBe("one");
});

it("retries publication of the same preview after an unconfirmed source lookup", async () => {
  const shop = await invite("retry");
  const { params, visitor } = shop;
  await shop.deploy("one");
  const { id } = await showBuild(shop, "two");
  const publish = () =>
    visitor.run(() => publishPreview({ name: params.project, id, replaces: 1 }));
  const recover = intercept(({ url }) =>
    url.includes("/commit/") ? new Response("No answer") : undefined,
  );
  expect(await publish()).toMatchObject({
    ok: false,
    message: expect.stringMatching(/confirm.*source.*again/iu),
  });
  await local.advance("0 minutes");
  expect(await shop.page()).toBe("one");
  recover();
  expect(await publish()).toMatchObject({ ok: true });
  await local.advance("0 minutes");
  expect(await shop.page()).toBe("two");
});

it("rechecks the source before an interrupted launch resumes", async () => {
  const shop = await invite("delayed");
  await shop.deploy("one");
  loseStart();
  await shop.deploy("two");
  intercept(({ url }) =>
    url.includes("/file?")
      ? Response.json({ origin: "https://elsewhere.example", cloud: shop.params.project })
      : undefined,
  );
  await local.advance("7 minutes");
  expect(await shop.page()).toBe("one");
  expect(await shop.status()).toMatchObject({
    live: { release: 1 },
    refused: { reason: expect.stringMatching(/pakshi\.json.*again/iu) },
  });
});

it("doesn't resume a refused build with missing source after receiving its last secret", async () => {
  const shop = await invite("blocked");
  await shop.deploy("one");
  const build = await shop.deploy("shop");
  const { params, ask } = shop;
  const recover = intercept(({ url }) =>
    url.includes("/commit/")
      ? Response.json({ success: false, errors: [] }, { status: 404 })
      : undefined,
  );
  await ask((cloud) =>
    cloud.secrets.set({
      params: { ...params, name: "WEATHER_KEY" },
      payload: { value: "sunny", reader: "site" },
    }),
  );
  await local.advance("0 minutes");
  expect(await shop.page()).toBe("one");
  expect((await shop.status()).refused).toMatchObject({
    build,
    reason: expect.stringMatching(/source.*again/iu),
  });
  recover();
  await shop.deploy("shop");
  expect(await shop.page()).toBe("shop");
});
