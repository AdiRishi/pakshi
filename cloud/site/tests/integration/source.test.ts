import { expect, it } from "vitest";

import { goBack, openSite, publishPreview, readReleases } from "../../src/pages/site";
import { site } from "../../src/site";
import { invite, local } from "../cloud";

it("keeps the original source for each release when deployments reuse identical files", async () => {
  const pete = await invite("pete");
  const { params, ask } = pete;
  const deploy = async (page: "one" | "two", commit?: string) => {
    const build = await pete.upload(page);
    const payload = { build, ...(commit !== undefined && { commit }) };
    await ask((cloud) => cloud.project.deploy({ params, payload }));
    await local.advance("0 minutes");
  };
  const find = (release: number | null) =>
    ask((cloud) => cloud.source.find({ params, payload: { release } }));

  await expect(find(null)).rejects.toThrow("isn't online yet");
  const first = "a".repeat(40);
  await deploy("one", first);
  await deploy("two");
  expect(await find(1)).toEqual({ release: 1, isLive: false, commit: first });
  await expect(find(null)).rejects.toThrow("The source of release 2 of pete-site wasn't saved");
  // It takes three deployments a minute.
  await local.advance("2 minutes");
  await deploy("two", "b".repeat(40));
  await deploy("two", "c".repeat(40));
  await expect(find(2)).rejects.toThrow("wasn't saved");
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
    ask((cloud) => cloud.project.preview({ params, payload: { build, commit } }));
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
    await ask((cloud) => cloud.project.deploy({ params, payload: { build, commit } }));
    await local.advance("0 minutes");
  }
  await local.advance("2 minutes");
  const rollBack = (release: number | null) =>
    ask((cloud) => cloud.project.rollBack({ params, payload: { release } }));
  expect(await rollBack(null)).toMatchObject({ release: 1 });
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
  const { ask, params, projectId, visitor } = tea;
  const name = params.project;
  const build = await tea.upload("one");
  const commit = "a".repeat(40);
  await ask((cloud) => cloud.project.deploy({ params, payload: { build, commit } }));
  await local.advance("0 minutes");
  await tea.deploy("two");
  // The same two builds have traded places many times without losing their files.
  await visitor.run(async () => {
    const { releases } = site.system.data;
    const first = await releases.get({ projectId, number: 1 });
    const second = await releases.get({ projectId, number: 2 });
    expect.assert(first && second);
    await site.system.batch((data) => {
      for (let number = 3; number <= 102; number++) {
        const { buildId } = number % 2 ? first : second;
        data.releases.create({ projectId, buildId, number, at: site.now(), backTo: number - 2 });
      }
    });
  });

  const page = (cursor: string | null) => visitor.run(() => readReleases({ name, cursor }));
  let earliest = await page(null);
  while (earliest.nextCursor) earliest = await page(earliest.nextCursor);
  expect(earliest.items.at(-1)).toMatchObject({ number: 1, canComeBack: true, commit });
  const source = () => ask((cloud) => cloud.source.find({ params, payload: { release: 1 } }));
  expect(await source()).toEqual({ release: 1, commit, isLive: false });
  expect(await visitor.run(() => goBack({ name, release: 1, replaces: 102 }))).toMatchObject({
    ok: true,
  });
  await local.advance("0 minutes");
  expect(await tea.page()).toBe("one");
  expect(await tea.status()).toMatchObject({ live: { release: 103, build } });
  expect(await source()).toEqual({ release: 1, commit, isLive: false });
});
