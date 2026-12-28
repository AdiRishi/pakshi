import { setImmediate } from "node:timers/promises";

import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { fakeCloud } from "../fake-cloud.ts";
import { buildOf, foundBy, openWalks, sha256 } from "../project.ts";

it("asks for the files that it doesn't have in the right size", async () => {
  const walks = await openWalks();
  const { build, missing } = await walks.upload(buildOf("one"));
  const script = sha256("the script of one");
  expect(missing.map(({ hash }) => hash).toSorted()).toEqual([script, sha256("one")].toSorted());
  expect(await walks.upload(buildOf("one"))).toEqual({ build, missing: [] });

  walks.account.objects.set(`projects/walks-id/files/${script}`, new Uint8Array(3));
  expect((await walks.upload(buildOf("one"))).missing.map(({ hash }) => hash)).toEqual([script]);
});

it("rolls back to retained builds without uploading them again and refuses an expired one", async () => {
  const walks = await openWalks();
  const live = await walks.wantBuild(buildOf("live"));
  foundBy(await walks.converge());
  const { build: forgotten } = await walks.upload(buildOf("0"));
  const { build: oldest } = await walks.upload(buildOf("1"));
  for (let page = 2; page <= 10; page += 1) await walks.upload(buildOf(String(page)));

  walks.wantAgain(forgotten);
  expect(await walks.converge()).toMatchObject({ status: "refused" });
  expect(await walks.page()).toMatchObject({ page: "live", release: 1 });
  walks.wantAgain(oldest);
  foundBy(await walks.converge());
  expect(await walks.page()).toMatchObject({ page: "1", release: 2 });
  walks.wantAgain(live.build);
  foundBy(await walks.converge());
  expect(await walks.page()).toMatchObject({ page: "live", release: 3 });
  const { missing } = await walks.upload(buildOf("0"));
  expect(missing).toContainEqual({ hash: sha256("0"), size: 1 });
});

it("never deploys a file that isn't what its hash says", async () => {
  const walks = await openWalks();
  await walks.wantBuild(buildOf("one"));
  walks.account.putObject(`projects/walks-id/files/${sha256("one")}`, Buffer.from("two"));
  expect(await walks.converge()).toMatchObject({ status: "refused" });
  expect(await walks.page()).toBeNull();
  foundBy(await walks.deploy(buildOf("one")));
  expect(await walks.page()).toMatchObject({ page: "one" });
});

it("takes an upload while a deployment prevents history cleanup", async () => {
  const walks = await openWalks();
  const { build: older } = await walks.upload(buildOf("first"));
  for (let i = 0; i < 8; i++) await walks.upload(buildOf(`earlier-${i}`));
  await walks.wantBuild(buildOf("production"));
  const next = buildOf("next");
  const { cloud, project, account } = walks;
  const offers: Awaited<ReturnType<typeof cloud.offerBuild>>[] = [];
  account.before("/deploy/prepare", async () => {
    offers.push(await cloud.offerBuild(project, next.manifest, []));
  });
  expect(await walks.converge()).toMatchObject({ status: "done" });
  expect(offers[0]).toMatchObject({
    status: "done",
    missing: expect.arrayContaining([{ hash: sha256("next"), size: 4 }]),
  });
  expect(await cloud.listBuilds(project)).toMatchObject({
    builds: expect.arrayContaining([older]),
  });
});

it("keeps a reoffered build deployable when another upload retires old files", async () => {
  const account = fakeCloud();
  // Finish pending requests before the test clock advances the other upload by a second.
  const { sleep } = account.clock;
  account.clock.sleep = (duration) =>
    Effect.andThen(
      Effect.promise(() => setImmediate()),
      sleep(duration),
    );
  const walks = await openWalks(account);
  const first = buildOf("tea");
  const { build } = await walks.upload(first);
  for (let index = 0; index < 9; index++) await walks.upload(buildOf(`later-${index}`));
  await Promise.all([walks.upload(buildOf("coffee")), walks.upload(first)]);
  walks.want({
    state: "online",
    build,
    runtime: await walks.cloud.previewRuntime(),
    domain: null,
    visitors: null,
  });
  foundBy(await walks.converge());
  expect(await walks.page()).toMatchObject({ page: "tea" });
});

it("defers an oversized offer during deployment without dropping an identical accepted build", async () => {
  const walks = await openWalks();
  const { project, account, cloud } = walks;
  const original = buildOf("tea");
  const { build } = await walks.upload(original);
  await walks.wantBuild(buildOf("production"));
  // R2 reports sizes without reading file contents. Share the bytes for the 2 GB fixture.
  const file = new Uint8Array(10_000_000);
  for (let index = 0; index < 200; index++)
    account.putObject(`projects/${project.id}/files/${sha256(String(index))}`, file);
  const before = foundBy(await cloud.listBuilds(project)).builds;
  const results: string[] = [];
  account.before("/deploy/prepare", async () => {
    for (const { manifest } of [original, buildOf("other")])
      results.push((await cloud.offerBuild(project, manifest, [])).status);
  });
  foundBy(await walks.converge());
  expect(results).toEqual(["later", "later"]);
  expect(foundBy(await cloud.listBuilds(project)).builds).toEqual(before);
  walks.wantAgain(build);
  foundBy(await walks.converge());
  expect(await walks.page()).toMatchObject({ page: "tea" });
});
