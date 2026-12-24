import { beforeEach, expect, it } from "vitest";

import { forgetJobs, open, publishNew, saved, type Collections, type Site } from "../site.ts";

const collections = {
  walks: {
    fields: {
      title: { type: "text", required: true, localized: true },
      guide: { type: "text" },
      places: { type: "integer" },
    },
  },
} as const satisfies Collections;

let site: Site;
beforeEach(async () => {
  forgetJobs();
  site = await open(collections);
});

it("changes only what site code sends and leaves the live page alone", async () => {
  const walk = await publishNew(site, "walks", { title: "Harbour", guide: "Jo" });
  const target = { id: walk.id, version: walk.version };
  const changed = await saved(
    site.code.save("walks", { locale: "en", target, values: { places: 12, guide: null } }),
  );
  expect(changed.data).toEqual({ title: "Harbour", places: 12 });
  expect((await site.get("walks", walk.id))?.data).toEqual({ title: "Harbour", guide: "Jo" });
  expect(await site.code.save("walks", { locale: "en", target, values: { guide: "Lee" } })).toEqual(
    { status: "conflict" },
  );
});

it("imports an article once, however often the job repeats, and publishes nothing", async () => {
  const article = (title: string) =>
    site.code.save("walks", { locale: "en", key: "feed:42", values: { title } });
  const results = await Promise.all([article("First"), article("First")]);
  expect(results.map(({ status }) => status).sort()).toEqual(["exists", "saved"]);
  expect(await article("Changed")).toMatchObject({
    status: "exists",
    draft: { data: { title: "First" } },
  });
  expect((await site.code.drafts("walks", { locale: "en" })).items).toHaveLength(1);
  expect((await site.list("walks")).items).toEqual([]);
});
