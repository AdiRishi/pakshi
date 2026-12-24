import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { forgetJobs, open, publishNew, saved, type Collections } from "../site.ts";

const title = { type: "text", required: true } as const;
const collections = {
  leaders: { fields: { title, bio: { type: "text", localized: true } } },
  walks: { fields: { title, leader: { type: "reference", collection: "leaders" } } },
} as const satisfies Collections;

beforeEach(forgetJobs);
afterEach(() => vi.useRealTimers());

it("deletes an entry with its history, languages and schedule once visitors cannot see it", async () => {
  const site = await open(collections);
  const english = await publishNew(site, "leaders", { title: "Ada" });
  const french = await site.draft("leaders", english.id, "fr");
  assert(french);
  const live = await saved(site.publish("leaders", french));
  expect(await site.delete("leaders", live)).toEqual({ status: "live", locales: ["en", "fr"] });

  await saved(site.withdraw("leaders", live));
  const current = await site.draft("leaders", english.id);
  assert(current);
  const withdrawn = await saved(site.withdraw("leaders", current));
  const at = Date.now() + 60_000;
  const scheduled = await saved(site.schedule("leaders", { ...withdrawn, at }));
  expect(await site.delete("leaders", withdrawn)).toEqual({ status: "conflict" });
  expect(await site.delete("leaders", scheduled)).toEqual({ status: "deleted" });
  expect(await site.draft("leaders", english.id)).toBeNull();
  expect(await site.history("leaders", english.id)).toEqual([]);
  vi.setSystemTime(at);
  await site.minute();
  expect(await site.get("leaders", english.id)).toBeNull();
});

it("keeps an entry that a draft, a schedule or a live page points at, and names them", async () => {
  const site = await open(collections);
  const lee = await saved(site.save("leaders", { locale: "en", data: { title: "Lee" } }));
  const linked = (name: string) => ({ title: name, leader: lee.id });
  const drafted = await saved(site.save("walks", { locale: "en", data: linked("Pier") }));
  const planned = await saved(site.save("walks", { locale: "en", data: linked("Quay") }));
  const at = Date.now() + 60_000;
  const scheduled = await saved(site.schedule("walks", { ...planned, at }));
  await saved(site.save("walks", { ...scheduled, data: { title: "Quay" } }));
  const live = await publishNew(site, "walks", linked("Loop"));
  await saved(site.save("walks", { ...live, data: { title: "Loop" } }));

  const result = await site.delete("leaders", lee);
  assert(result.status === "referenced");
  expect(result.by.map(({ id }) => id).sort()).toEqual([drafted.id, planned.id, live.id].sort());
  expect((await site.draft("leaders", lee.id))?.data).toEqual({ title: "Lee" });
});

it("lets site code delete only the version it read, and nothing that staff scheduled", async () => {
  const site = await open(collections);
  const lee = await saved(site.save("leaders", { locale: "en", data: { title: "Lee" } }));
  const next = await saved(site.save("leaders", { ...lee, data: { title: "Lea" } }));
  expect(await site.code.delete("leaders", lee)).toEqual({ status: "conflict" });
  const at = Date.now() + 60_000;
  const planned = await saved(site.schedule("leaders", { ...next, at }));
  expect(await site.code.delete("leaders", planned)).toEqual({
    status: "scheduled",
    locales: ["en"],
  });
  const canceled = await saved(site.cancel("leaders", planned));
  expect(await site.code.delete("leaders", canceled)).toEqual({ status: "deleted" });
});
