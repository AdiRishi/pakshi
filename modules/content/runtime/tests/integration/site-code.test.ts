import { beforeEach, expect, it } from "vitest";

import { forgetJobs, open, publishNew, saved, type Collections, type Site } from "../site.ts";

const collections = {
  leaders: { fields: { name: { type: "text", required: true } } },
  walks: {
    fields: {
      title: { type: "text", required: true, localized: true },
      guide: { type: "text" },
      leader: { type: "reference", collection: "leaders" },
    },
  },
} as const satisfies Collections;

let site: Site;
beforeEach(async () => {
  forgetJobs();
  site = await open(collections);
});

it("changes only what site code sends and leaves the live page alone", async () => {
  const jo = await publishNew(site, "leaders", { name: "Jo" });
  const walk = await publishNew(site, "walks", { title: "Harbour", guide: "Jo" });
  const { items } = await site.code.drafts("walks", { locale: "en" });
  expect(items).toMatchObject([{ id: walk.id, data: { title: "Harbour", guide: "Jo" } }]);
  const target = { id: walk.id, version: walk.version };
  const filled = await saved(
    site.code.save("walks", { locale: "en", target, values: { leader: jo.id } }),
  );
  expect(filled.data).toEqual({ title: "Harbour", guide: "Jo", leader: jo.id });
  expect((await site.get("walks", walk.id))?.data).toEqual({
    title: "Harbour",
    guide: "Jo",
    leaderId: null,
  });
  expect(await site.code.save("walks", { locale: "en", target, values: { guide: "Lee" } })).toEqual(
    { status: "conflict" },
  );
  const cleared = await saved(
    site.code.save("walks", {
      locale: "en",
      target: { id: filled.id, version: filled.version },
      values: { guide: null },
    }),
  );
  expect(cleared.data).toEqual({ title: "Harbour", leader: jo.id });
});

it("publishes and withdraws the version it read, and history names the site", async () => {
  const draft = await saved(
    site.code.save("walks", { locale: "en", values: { title: "Imported" } }),
  );
  expect(await site.get("walks", draft.id)).toBeNull();
  const live = await saved(site.code.publish("walks", draft));
  expect((await site.get("walks", draft.id))?.data).toMatchObject({ title: "Imported" });
  const edited = await saved(site.save("walks", { ...live, data: { title: "Edited by staff" } }));
  expect(await site.code.publish("walks", live)).toEqual({ status: "conflict" });
  await saved(site.code.withdraw("walks", edited));
  expect(await site.get("walks", draft.id)).toBeNull();
  const history = await site.history("walks", draft.id);
  expect(history.map(({ action, actor }) => [action, actor])).toEqual([
    ["withdraw", "site"],
    ["save", "editor"],
    ["publish", "site"],
    ["save", "site"],
  ]);
});

it("holds site code to the same rules before anything becomes public", async () => {
  const draft = await saved(site.code.save("walks", { locale: "en", values: { guide: "Jo" } }));
  expect(await site.code.publish("walks", draft)).toEqual({
    status: "invalid",
    errors: { title: "required" },
  });
  const unknown = { leader: crypto.randomUUID() };
  expect(await site.code.save("walks", { locale: "en", values: unknown })).toEqual({
    status: "invalid",
    errors: { leader: "reference" },
  });
});

it("imports an article once, however often the job repeats", async () => {
  const article = (title: string) =>
    site.code.save("walks", { locale: "en", key: "feed:42", values: { title } });
  const results = await Promise.all([article("First"), article("First")]);
  expect(results.map(({ status }) => status).sort()).toEqual(["exists", "saved"]);
  expect(await article("Changed")).toMatchObject({
    status: "exists",
    draft: { data: { title: "First" } },
  });
  expect((await site.drafts("walks", { locale: "en" })).items).toHaveLength(1);
  const leader = { locale: "en", key: "feed:42", values: { name: "Jo" } };
  expect((await site.code.save("leaders", leader)).status).toBe("saved");
});
