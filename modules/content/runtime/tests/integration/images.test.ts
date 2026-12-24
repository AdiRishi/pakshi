import { assert, beforeEach, expect, it } from "vitest";

import { forgetJobs, open, publishNew, saved, type Collections, type Site } from "../site.ts";

const image = { type: "media" } as const;
const collections = {
  walks: {
    fields: {
      title: { type: "text" },
      note: { type: "text" },
      map: image,
      poster: { ...image, localized: true },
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

it("takes only the files that a field asks for, and a private one only in a private field", async () => {
  const pdf = ["application/pdf"] as const;
  const course = await open({
    lessons: {
      fields: {
        menu: { type: "media", accept: pdf },
        notes: { type: "media", accept: pdf, private: true },
      },
    },
  });
  const file = () => new File(["%PDF-1.7"], "lesson.pdf", { type: "application/pdf" });
  const photo = await course.upload();
  const free = await course.uploadFile(file());
  const paid = await course.uploadFile(file(), true);
  const save = (data: Record<string, string>) => course.save("lessons", { locale: "en", data });
  expect(await save({ menu: photo, notes: free })).toMatchObject({
    status: "invalid",
    errors: { menu: "media", notes: "media" },
  });
  expect(await save({ menu: paid })).toMatchObject({ errors: { menu: "media" } });
  await publishNew(course, "lessons", { menu: free, notes: paid });
  expect(await course.shownImages([free, paid])).toEqual([free]);
});

it("saves and publishes a page with thirty images", async () => {
  const images = await Promise.all(Array.from({ length: 30 }, () => site.upload()));
  const body = images.map((image) => ({ type: "stop", data: { details: { image } } }));
  await publishNew(site, "walks", { body });
  expect(await site.shownImages(images)).toEqual(images);
});

it("stops a release that makes a field private while a draft or a live page has a file there", async () => {
  const release = (isPrivate: boolean) => {
    const file = { ...image, private: isPrivate };
    return open({
      lessons: {
        fields: {
          title: { type: "text" },
          notes: file,
          body: { type: "blocks", blocks: { part: { notes: file } } },
        },
      },
    });
  };
  const course = await release(false);
  const notes = await course.upload();
  const nested = [{ type: "part", data: { notes } }];
  const first = await publishNew(course, "lessons", { notes });
  // The draft is empty now, but visitors can still open the file.
  const edited = await saved(course.save("lessons", { ...first, data: {} }));
  await expect(release(true)).rejects.toThrow("lessons.notes already has files");
  await saved(course.publish("lessons", edited));
  const draft = await saved(course.save("lessons", { locale: "en", data: { body: nested } }));
  await expect(release(true)).rejects.toThrow("lessons.body already has files");
  await saved(course.save("lessons", { ...draft, data: {} }));
  await release(true);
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

it("keeps an image that a draft, a schedule or a live page needs, and says where it is", async () => {
  const photo = await site.upload();
  const body = [{ type: "stop", data: { details: { image: photo } } }];
  const live = await publishNew(site, "walks", { title: "Loop", body });
  await saved(site.save("walks", { ...live, data: { title: "Loop" } }));
  const planned = await saved(
    site.save("walks", { locale: "en", data: { title: "Quay", map: photo } }),
  );
  const at = Date.now() + 60_000;
  const scheduled = await saved(site.schedule("walks", { ...planned, at }));
  await saved(site.save("walks", { ...scheduled, data: { title: "Quay" } }));
  const pier = await saved(site.save("walks", { locale: "en", data: { title: "Pier" } }));
  const french = await site.draft("walks", pier.id, "fr");
  assert(french);
  await saved(site.save("walks", { ...french, data: { title: "Pier", poster: photo } }));

  const result = await site.deleteImage(photo);
  assert(result.status === "used");
  const place = (title: string, id: string, locale: string) => ({
    label: "Walks",
    title,
    open: `/content/walks/${id}?locale=${locale}`,
  });
  expect(result.by.toSorted((a, b) => (a.title < b.title ? -1 : 1))).toEqual([
    place("Loop", live.id, "en"),
    place("Pier", pier.id, "fr"),
    place("Quay", planned.id, "en"),
  ]);
  expect(await site.shownImages([photo])).toEqual([photo]);
});

it("deletes an image that only the history shows, and restores the rest of that revision", async () => {
  const [photo, other] = [await site.upload(), await site.upload()];
  const stop = (image: string) => ({ type: "stop", data: { details: { image } } });
  const data = { title: "Loop", map: photo, body: [stop(photo), stop(other)] };
  const first = await saved(site.save("walks", { locale: "en", data }));
  const edited = await saved(site.save("walks", { ...first, data: { title: "Ring" } }));
  expect(await site.deleteImage(photo)).toEqual({ status: "deleted" });
  expect(await site.save("walks", { ...edited, data: { map: photo } })).toEqual({
    status: "invalid",
    errors: { map: "media" },
  });

  const revision = (await site.history("walks", first.id)).at(-1);
  assert(revision);
  const restored = await saved(site.restore("walks", { ...edited, revision: revision.id }));
  expect(restored.data).toMatchObject({
    title: "Loop",
    body: [{ data: { details: {} } }, { data: { details: { image: other } } }],
  });
  expect(restored.data).not.toHaveProperty("map");
  expect(JSON.stringify(restored.data)).not.toContain(photo);
});
