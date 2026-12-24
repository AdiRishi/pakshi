import type { Field } from "@repo/fields";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import {
  beforeChange,
  forgetJobs,
  open,
  publishNew,
  saved,
  type Collections,
  type Site,
} from "../site.ts";

const note = { type: "text" } as const;
const collections = {
  walks: {
    fields: {
      note,
      slug: { type: "text", unique: true },
      map: { type: "media" },
      body: {
        localized: true,
        type: "blocks",
        blocks: { stop: { details: { type: "group", fields: { image: { type: "media" } } } } },
      },
    },
  },
} as const satisfies Collections;
const limited = { walks: { fields: { note } } } as const;
const name = "walks";

let site: Site;
beforeEach(async () => {
  forgetJobs();
  site = await open(collections);
});
afterEach(() => vi.useRealTimers());

const stops = (...images: string[]) =>
  images.map((image) => ({ type: "stop", data: { details: { image } } }));

async function read(id: string, locale = "en") {
  const draft = await site.draft(name, id, locale);
  assert(draft);
  return draft;
}

async function draftImageReplacement() {
  const original = await site.upload();
  const replacement = await site.upload();
  const live = await publishNew(site, name, { map: original });
  const edit = await saved(site.save(name, { ...live, data: { map: replacement } }));
  return { original, replacement, edit };
}

it("refuses a missing image at its nested field path before a draft is saved", async () => {
  const data = { body: stops(crypto.randomUUID()) };
  expect(await site.save(name, { locale: "en", data })).toEqual({
    status: "invalid",
    errors: { "body.0.data.details.image": "media" },
  });
});

it("keeps only live images when hidden fields are republished and revokes them on withdrawal", async () => {
  const shared = await site.upload();
  const translated = await site.upload();
  const pending = await site.upload();
  const live = await publishNew(site, name, { map: shared, body: stops(translated) });
  const draft = await saved(site.save(name, { ...live, data: { map: pending } }));
  const updated = await open(limited, { hides: true });
  const current = await updated.draft(name, draft.id);
  assert(current);
  const edit = await saved(updated.save(name, { ...current, data: { note: "Pier" } }));
  const published = await saved(updated.publish(name, edit));
  const ids = [shared, translated, pending];
  expect(await updated.shownImages(ids)).toEqual([shared, translated]);
  await saved(updated.withdraw(name, published));
  expect((await updated.readImage(shared)).status).toBe(404);
  expect(await updated.shownImages(ids)).toEqual([]);
});

it("does not show an image again after a page was withdrawn while Media was off", async () => {
  const image = await site.upload();
  const { id } = await publishNew(site, name, { map: image });
  const without = await open(limited, { hides: true, withMedia: false });
  const current = await without.draft(name, id);
  assert(current);
  await saved(without.withdraw(name, current));
  const again = await open(collections);
  expect(await again.shownImages([image])).toEqual([]);
  expect((await again.readImage(image)).status).toBe(404);
});

it("revokes a shared image only when the edit removing its last reference commits", async () => {
  const image = await site.upload();
  const live = await publishNew(site, name, { map: image, slug: "pier" });
  const other = await publishNew(site, name, { map: image, slug: "quay" });
  const edit = await saved(site.save(name, { ...live, data: { slug: "quay" } }));
  expect(await site.publish(name, edit)).toEqual({
    status: "invalid",
    errors: { slug: "unique" },
  });
  await saved(site.withdraw(name, other));
  expect((await site.readImage(image)).status).toBe(200);
  await saved(site.publish(name, edit));
  expect((await site.readImage(image)).status).toBe(404);
  expect(await site.shownImages([image])).toEqual([]);
});

it("shows only images from the reviewed draft in preview without making their bytes public", async () => {
  const included = await site.upload();
  const unrelated = await site.upload();
  const data = { body: stops(included, included), note: unrelated };
  const pending = await saved(site.save(name, { locale: "en", data }));
  const grant = await site.issuePreview(name, pending);
  assert(grant.status === "issued");
  expect((await site.preview(grant.token))?.previewImages).toEqual({
    [included]: { src: expect.stringMatching(/^data:image\/webp;base64,/u), alt: "Harbour" },
  });
  expect((await site.readImage(included)).status).toBe(404);
  const live = await saved(site.publish(name, pending));
  expect(await site.get(name, live.id)).not.toHaveProperty("previewImages");
  expect(await site.shownImages([included, unrelated])).toEqual([included]);
});

it("replaces the shared image on all live translations while leaving translated drafts private", async () => {
  const original = await site.upload();
  const replacement = await site.upload();
  const privateImage = await site.upload();
  const live = await publishNew(site, name, { map: original });
  const french = await saved(site.publish(name, await read(live.id, "fr")));
  await saved(site.save(name, { ...french, data: { map: original, body: stops(privateImage) } }));
  const english = await read(live.id);
  const updated = await saved(
    site.publish(name, await saved(site.save(name, { ...english, data: { map: replacement } }))),
  );
  await saved(site.withdraw(name, updated));
  const ids = [original, replacement, privateImage];
  expect(await site.shownImages(ids)).toEqual([replacement]);
  await saved(site.withdraw(name, await read(live.id, "fr")));
  expect(await site.shownImages(ids)).toEqual([]);
});

it("publishes only the scheduled image even after a new draft replaces it", async () => {
  const reviewed = await site.upload();
  const later = await site.upload();
  const draft = await saved(site.save(name, { locale: "en", data: { body: stops(reviewed) } }));
  const at = Date.now() + 60_000;
  const scheduled = await saved(site.schedule(name, { ...draft, at }));
  await saved(site.save(name, { ...scheduled, data: { body: stops(later) } }));
  expect(await site.shownImages([reviewed])).toEqual([]);
  vi.setSystemTime(at);
  await site.minute();
  expect(await site.shownImages([reviewed, later])).toEqual([reviewed]);
});

it("keeps image visibility in sync when publishing races withdrawal", async () => {
  const { original, replacement, edit } = await draftImageReplacement();
  const outcomes = await Promise.all([site.publish(name, edit), site.withdraw(name, edit)]);
  expect(outcomes.map(({ status }) => status).sort()).toEqual(["conflict", "saved"]);
  const current = await site.get(name, edit.id);
  expect(await site.shownImages([original, replacement])).toEqual(
    current ? [current.data.map] : [],
  );
});

it("keeps the live image if another edit commits just before publication", async () => {
  const { original, replacement, edit } = await draftImageReplacement();
  const racing = await open(collections, {
    db: beforeChange(() => saved(site.save(name, { ...edit, data: { note: "Later edit" } }))),
  });
  expect(await racing.publish(name, edit)).toEqual({ status: "conflict" });
  expect(await site.shownImages([original, replacement])).toEqual([original]);
  expect((await site.history(name, edit.id)).map(({ action }) => action)).toEqual([
    "save",
    "save",
    "publish",
    "save",
  ]);
});

it("names the module to add when a site has image fields without a library", async () => {
  await expect(open(collections, { withMedia: false })).rejects.toThrow(
    /walks has an image field.*media\(\).*@pakshi\/media/u,
  );
});

it("keeps an image inside a group public while a rollback hides it", async () => {
  const card = <const Parts extends Readonly<Record<string, Field>>>(parts: Parts) =>
    ({
      walks: { fields: { card: { type: "group", fields: { title: note, ...parts } } } },
    }) as const;
  const full = card({ photo: { type: "media" } });
  const site = await open(full);
  const photo = await site.upload();
  const live = await publishNew(site, name, { card: { title: "Pier", photo } });
  const without = await open(card({}), { hides: true });
  const current = await without.draft(name, live.id);
  assert(current);
  const edit = await saved(without.save(name, { ...current, data: { card: { title: "Quay" } } }));
  await saved(without.publish(name, edit));
  const again = await open(full);
  expect((await again.get(name, live.id))?.data).toEqual({ card: { title: "Quay", photo } });
  expect(await again.shownImages([photo])).toEqual([photo]);
});
