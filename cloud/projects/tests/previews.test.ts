import { liveModulesOf } from "@repo/testing/cloudflare";
import { assert, expect, it } from "vitest";

import { scriptOf } from "./fake-cloud.ts";
import { buildOf, foundBy, openWalks, readPage, sha256 } from "./project.ts";

type Walks = Awaited<ReturnType<typeof openWalks>>;

const record = { claim: async () => {}, note: async () => {} };
const order = async ({ cloud, account }: Walks, build: string) => ({
  build,
  runtime: await cloud.previewRuntime(),
  until: new Date(account.clock.currentTimeMillisUnsafe() + 600_000),
});
const preview = async (walks: Walks, page: string, added?: string) => {
  const { build } = await walks.upload(buildOf(page, {}, { added }));
  return foundBy(await walks.cloud.putPreview(walks.project, await order(walks, build), record));
};

it("keeps both reviews open before launch with independent releases, files, modules and Studio", async () => {
  const walks = await openWalks();
  const { account, project } = walks;
  const first = "export default { version: 1 };";
  const second = "export default { version: 2 };";
  walks.approveRuntimeAdditions(sha256(first), sha256(second));
  const one = await preview(walks, "tea", first);
  const two = await preview(walks, "coffee", second);
  expect(one.address).not.toBe(two.address);
  expect(one.studio).not.toBe(two.studio);
  expect(await walks.page()).toBeNull();
  const buckets = new Set<string>();
  for (const [review, page, modules] of [
    [one, "tea", first],
    [two, "coffee", second],
  ] as const) {
    expect(review.problem).toBeNull();
    expect(await readPage(await account.fetch(review.address))).toEqual({
      page,
      release: 1,
      trusted: true,
      secrets: {},
    });
    expect((await account.fetch(review.address + "/assets/" + page + ".js")).ok).toBe(true);
    const name = new URL(review.address).hostname.split(".")[0];
    assert.isDefined(name);
    const key = scriptOf.runtime(name);
    const runtime = account.scripts.get(key);
    const database = account.databases.get(key);
    assert.isDefined(runtime);
    assert.isDefined(database);
    expect(database.live).toBe(1);
    expect(liveModulesOf(runtime, database)).toBe(modules);
    const bucket = runtime.bindings.find(({ name }) => name === "FILES")?.bucket_name;
    assert.isDefined(bucket);
    expect(account.buckets.has(bucket)).toBe(true);
    buckets.add(bucket);
    expect(foundBy(await walks.cloud.previewEmails(project, review.id, 0)).emails).toEqual([]);
    const link = foundBy(await walks.cloud.previewLink(project, review.id, "owner@example.org"));
    expect(new URL(link.url).origin).toBe(review.studio);
  }
  expect(buckets.size).toBe(2);
  foundBy(await walks.cloud.endPreview(project, one.id));
  expect((await account.fetch(one.address)).status).toBe(404);
  expect((await account.fetch(two.address)).status).toBe(200);
  expect(account.databases.size).toBe(1);
  expect(account.buckets.size).toBe(2);
});
