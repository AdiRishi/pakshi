import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { beforeChange, forgetJobs, open, publishNew, saved, type Collections } from "../site.ts";

const title = { type: "text", required: true } as const;
const collections = {
  leaders: { fields: { title, bio: { type: "text", localized: true } } },
  walks: {
    fields: {
      title,
      leader: { type: "reference", collection: "leaders" },
      guides: { type: "reference", collection: "leaders", many: true, localized: true },
    },
  },
} as const satisfies Collections;

beforeEach(forgetJobs);
afterEach(() => vi.useRealTimers());

it("deletes an entry with its history, languages and schedule once visitors cannot see it", async () => {
  const site = await open(collections);
  const english = await publishNew(site, "leaders", { title: "Ada" });
  const draft = await site.draft("leaders", english.id, "fr");
  assert(draft);
  const french = await saved(site.publish("leaders", draft));
  expect(await site.delete("leaders", french)).toEqual({ status: "live", locales: ["en", "fr"] });
  const hidden = await saved(site.withdraw("leaders", french));
  expect(await site.delete("leaders", hidden)).toEqual({ status: "live", locales: ["en"] });
  const current = await site.draft("leaders", english.id);
  assert(current);
  const withdrawn = await saved(site.withdraw("leaders", current));
  const at = Date.now() + 60_000;
  const scheduled = await saved(site.schedule("leaders", { ...withdrawn, at }));
  expect(await site.delete("leaders", withdrawn)).toEqual({ status: "conflict" });
  expect(await site.delete("leaders", scheduled)).toEqual({ status: "deleted" });
  expect(await site.draft("leaders", english.id)).toBeNull();
  expect(await site.history("leaders", english.id)).toEqual([]);
  expect((await site.drafts("leaders", { locale: "en" })).items).toEqual([]);
  expect(await site.delete("leaders", scheduled)).toEqual({ status: "missing" });
  vi.setSystemTime(at);
  await site.minute();
  expect(await site.get("leaders", english.id)).toBeNull();
});

it("names the entries that point at it from a draft, a schedule or a live page", async () => {
  const site = await open(collections);
  const lee = await saved(site.save("leaders", { locale: "en", data: { title: "Lee" } }));
  const refused = (id: string, name: string) => ({
    status: "referenced",
    by: [{ collection: "walks", id, title: name }],
  });
  const drafted = await saved(
    site.save("walks", { locale: "fr", data: { title: "Pier", guides: [lee.id] } }),
  );
  expect(await site.delete("leaders", lee)).toEqual(refused(drafted.id, "Pier"));
  await saved(site.save("walks", { ...drafted, data: { title: "Pier" } }));

  const planned = await saved(
    site.save("walks", { locale: "en", data: { title: "Quay", leader: lee.id } }),
  );
  const at = Date.now() + 60_000;
  const scheduled = await saved(site.schedule("walks", { ...planned, at }));
  const edited = await saved(site.save("walks", { ...scheduled, data: { title: "Quay" } }));
  expect(await site.delete("leaders", lee)).toEqual(refused(planned.id, "Quay"));
  await saved(site.cancel("walks", edited));

  const live = await publishNew(site, "walks", { title: "Loop", leader: lee.id, guides: [lee.id] });
  const pending = await saved(site.save("walks", { ...live, data: { title: "Loop" } }));
  const limited = await open(
    { leaders: collections.leaders, walks: { fields: { title } } },
    { hides: true },
  );
  const seen = await limited.draft("leaders", lee.id);
  assert(seen);
  expect(await limited.delete("leaders", seen)).toEqual(refused(live.id, "Loop"));
  const again = await open(collections);
  await saved(again.publish("walks", pending));
  expect(await again.delete("leaders", lee)).toEqual({ status: "deleted" });
});

it("restores an older revision without the entries that were deleted since", async () => {
  const site = await open(collections);
  const [lee, kim] = [
    await saved(site.save("leaders", { locale: "en", data: { title: "Lee" } })),
    await saved(site.save("leaders", { locale: "en", data: { title: "Kim" } })),
  ];
  const data = { title: "Pier", leader: lee.id, guides: [lee.id, kim.id] };
  const first = await saved(site.save("walks", { locale: "en", data }));
  const [revision] = await site.history("walks", first.id);
  assert(revision);
  const emptied = await saved(site.save("walks", { ...first, data: { title: "Pier" } }));
  expect(await site.delete("leaders", lee)).toEqual({ status: "deleted" });
  const restored = await saved(site.restore("walks", { ...emptied, revision: revision.id }));
  expect(restored.data).toEqual({ title: "Pier", guides: [kim.id] });
});

it("keeps an entry that someone points at or publishes while it is being deleted", async () => {
  const site = await open(collections);
  const lee = await saved(site.save("leaders", { locale: "en", data: { title: "Lee" } }));
  const walk = { locale: "en", data: { title: "Pier", leader: lee.id } };
  const linked = await open(collections, {
    db: beforeChange(() => saved(site.save("walks", walk))),
  });
  expect(await linked.delete("leaders", lee)).toEqual({ status: "conflict" });
  const kim = await saved(site.save("leaders", { locale: "en", data: { title: "Kim" } }));
  const published = await open(collections, {
    db: beforeChange(() => saved(site.publish("leaders", kim))),
  });
  expect(await published.delete("leaders", kim)).toEqual({ status: "conflict" });
  expect((await site.get("leaders", kim.id))?.data).toEqual({ title: "Kim" });
  expect((await site.draft("leaders", lee.id))?.data).toEqual({ title: "Lee" });
});

it("lets site code delete the version it read", async () => {
  const site = await open(collections);
  const lee = await saved(site.save("leaders", { locale: "en", data: { title: "Lee" } }));
  const next = await saved(site.save("leaders", { ...lee, data: { title: "Lea" } }));
  expect(await site.code.delete("leaders", lee)).toEqual({ status: "conflict" });
  expect(await site.code.delete("leaders", next)).toEqual({ status: "deleted" });
});

it("keeps an entry that staff scheduled when site code deletes it", async () => {
  const site = await open(collections);
  const at = Date.now() + 60_000;
  const lee = await saved(site.save("leaders", { locale: "en", data: { title: "Lee" } }));
  const planned = await saved(site.schedule("leaders", { ...lee, at }));
  const refused = { status: "scheduled", locales: ["en"] };
  expect(await site.code.delete("leaders", planned)).toEqual(refused);

  const kim = await saved(site.save("leaders", { locale: "en", data: { title: "Kim" } }));
  const racing = await open(collections, {
    db: beforeChange(() => saved(site.schedule("leaders", { ...kim, at }))),
  });
  expect(await racing.code.delete("leaders", kim)).toEqual({ status: "conflict" });
  expect(await site.draft("leaders", kim.id)).toMatchObject({ scheduledAt: at });
  expect(await site.delete("leaders", planned)).toEqual({ status: "deleted" });
});

it("refuses a draft whose reference is deleted while it is being saved", async () => {
  const site = await open(collections);
  const lee = await saved(site.save("leaders", { locale: "en", data: { title: "Lee" } }));
  const walk = await saved(site.save("walks", { locale: "en", data: { title: "Pier" } }));
  const racing = await open(collections, {
    db: beforeChange(async () => {
      expect(await site.delete("leaders", lee)).toEqual({ status: "deleted" });
    }),
  });
  const data = { title: "Pier", leader: lee.id };
  expect(await racing.save("walks", { ...walk, data })).toEqual({
    status: "invalid",
    errors: { leader: "reference" },
  });
  expect((await site.draft("walks", walk.id))?.data).toEqual({ title: "Pier" });
});
