import { assert, beforeEach, expect, it } from "vitest";

import { forgetJobs, open, publishNew, saved, type Collections, type Site } from "../site.ts";

const image = { type: "media" } as const;
const collections = {
  walks: {
    fields: {
      note: { type: "text" },
      map: image,
      body: { type: "blocks", blocks: { stop: { details: { type: "group", fields: { image } } } } },
    },
  },
} as const satisfies Collections;

let site: Site;
beforeEach(async () => {
  forgetJobs();
  site = await open(collections);
});

it("shows an image to visitors only while a live page uses it", async () => {
  const shared = await site.upload();
  const nested = await site.upload();
  const pending = await site.upload();
  const all = [shared, nested, pending];
  const body = [{ type: "stop", data: { details: { image: nested } } }];
  const first = await publishNew(site, "walks", { map: shared, body });
  const second = await publishNew(site, "walks", { map: shared });
  const edit = await saved(site.save("walks", { ...first, data: { map: pending } }));
  expect(await site.shownImages(all)).toEqual([shared, nested]);
  expect((await site.readImage(pending)).status).toBe(404);

  await saved(site.publish("walks", edit));
  expect(await site.shownImages(all)).toEqual([shared, pending]);
  await saved(site.withdraw("walks", second));
  expect(await site.shownImages(all)).toEqual([pending]);
  expect((await site.readImage(shared)).status).toBe(404);
});

it("shows a draft's own images in its preview without making them public", async () => {
  const included = await site.upload();
  const unrelated = await site.upload();
  const data = { map: included, note: unrelated };
  const pending = await saved(site.save("walks", { locale: "en", data }));
  const grant = await site.issuePreview("walks", pending);
  assert(grant.status === "issued");
  expect((await site.preview(grant.token))?.previewImages).toEqual({
    [included]: { src: expect.stringMatching(/^data:image\/webp;base64,/u), alt: "Harbour" },
  });
  expect((await site.readImage(included)).status).toBe(404);
});
