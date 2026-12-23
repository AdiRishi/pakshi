import { makeMedia } from "@pakshi/media-runtime";
import type { Change, ContentConfig, Draft } from "@repo/content-contract";
import { env } from "cloudflare:workers";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { makeContent } from "../../src/index.ts";

const config: ContentConfig = {
  id: "content",
  locales: ["en", "fr"],
  defaultLocale: "en",
  collections: {
    walks: {
      publishing: true,
      fields: {
        note: { type: "text" },
        slug: { type: "text", unique: true },
        map: { type: "media" },
        body: {
          localized: true,
          type: "blocks",
          blocks: { stop: { details: { type: "group", fields: { image: { type: "media" } } } } },
        },
      },
    },
  },
};
const actor = "publisher";
const name = "walks";
const media = makeMedia(env.DB, env.MEDIA);
const content = makeContent(env.DB, config, media);
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";

beforeEach(async () => {
  await media.initialize();
  await content.initialize();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function upload() {
  const file = new File([Uint8Array.fromBase64(png)], "walk.png", { type: "image/png" });
  return media.upload({ original: file, small: file, alt: "Harbour", folder: "walks" });
}

function stops(...images: string[]) {
  return images.map((image) => ({ type: "stop", data: { details: { image } } }));
}

async function saved(pending: Promise<Change>) {
  const result = await pending;
  assert(result.status === "saved", JSON.stringify(result));
  return result.draft;
}

async function read(id: string, locale = "en") {
  const draft = await content.draft(name, id, locale);
  assert(draft);
  return draft;
}

function publish(draft: Draft) {
  return saved(content.publish(name, draft, actor));
}

async function draftImageReplacement() {
  const original = await upload();
  const replacement = await upload();
  const live = await publish(
    await saved(content.save(name, { locale: "en", data: { map: original.id } }, actor)),
  );
  const edit = await saved(content.save(name, { ...live, data: { map: replacement.id } }, actor));
  return { original, replacement, edit };
}

it("refuses a missing image at its nested field path before a draft is saved", async () => {
  const result = await content.save(
    name,
    { locale: "en", data: { body: stops(crypto.randomUUID()) } },
    actor,
  );
  expect(result).toEqual({ status: "invalid", errors: { "body.0.data.details.image": "media" } });
});

it("keeps only live images when hidden fields are republished and revokes them on withdrawal", async () => {
  const shared = await upload();
  const translated = await upload();
  const pending = await upload();
  const data = { map: shared.id, body: stops(translated.id) };
  const live = await publish(await saved(content.save(name, { locale: "en", data }, actor)));
  const draft = await saved(content.save(name, { ...live, data: { map: pending.id } }, actor));
  const updated = makeContent(env.DB, {
    ...config,
    collections: { walks: { publishing: true, fields: { note: { type: "text" } } } },
  });
  await updated.initialize();
  const current = await updated.draft(name, draft.id, "en");
  assert(current);
  const edit = await saved(updated.save(name, { ...current, data: { note: "Pier" } }, actor));
  const published = await saved(updated.publish(name, edit, actor));
  const ids = [shared.id, translated.id, pending.id];
  expect(await media.getMany(ids)).toMatchObject([{ id: shared.id }, { id: translated.id }]);
  await saved(updated.withdraw(name, published, actor));
  await media.initialize();
  expect((await media.read(shared.id, "small")).status).toBe(404);
  expect(await media.getMany(ids)).toEqual([]);
});

it("revokes a shared image only when the edit removing its last reference commits", async () => {
  const image = await upload();
  const data = { map: image.id, slug: "pier" };
  const live = await publish(await saved(content.save(name, { locale: "en", data }, actor)));
  const other = await publish(
    await saved(content.save(name, { locale: "en", data: { ...data, slug: "quay" } }, actor)),
  );
  const edit = await saved(content.save(name, { ...live, data: { slug: "quay" } }, actor));
  expect(await content.publish(name, edit, actor)).toEqual({
    status: "invalid",
    errors: { slug: "unique" },
  });
  await saved(content.withdraw(name, other, actor));
  const file = await media.read(image.id, "small");
  expect(await file.bytes()).toEqual(Uint8Array.fromBase64(png));
  await publish(edit);
  expect((await media.read(image.id, "small")).status).toBe(404);
  expect(await media.getMany([image.id])).toEqual([]);
});

it("shows only images from the reviewed draft in preview without making their bytes public", async () => {
  const included = await upload();
  const unrelated = await upload();
  const pending = await saved(
    content.save(
      name,
      { locale: "en", data: { body: stops(included.id, included.id), note: unrelated.id } },
      actor,
    ),
  );
  const grant = await content.issuePreview(name, pending);
  assert(grant);
  const preview = await content.preview(grant.token);
  expect(preview?.previewImages).toEqual({
    [included.id]: { src: "data:image/png;base64," + png, alt: "Harbour" },
  });
  expect((await media.read(included.id, "small")).status).toBe(404);
  const live = await publish(pending);
  expect(await content.get(name, live.id, {})).not.toHaveProperty("previewImages");
  expect(await media.getMany([included.id, unrelated.id])).toMatchObject([{ id: included.id }]);
  const file = await media.read(included.id, "small");
  expect(new Uint8Array(await file.arrayBuffer()).toBase64()).toBe(png);
  await saved(content.withdraw(name, live, actor));
  expect(await media.getMany([included.id])).toEqual([]);
  expect((await media.read(included.id, "small")).status).toBe(404);
  expect((await media.get(included.id))?.id).toBe(included.id);
});

it("replaces the shared image on all live translations while leaving translated drafts private", async () => {
  const original = await upload();
  const replacement = await upload();
  const privateImage = await upload();
  const live = await publish(
    await saved(content.save(name, { locale: "en", data: { map: original.id } }, actor)),
  );
  const french = await publish(await read(live.id, "fr"));
  await saved(
    content.save(
      name,
      { ...french, data: { map: original.id, body: stops(privateImage.id) } },
      actor,
    ),
  );
  const english = await read(live.id);
  const updated = await publish(
    await saved(content.save(name, { ...english, data: { map: replacement.id } }, actor)),
  );
  await saved(content.withdraw(name, updated, actor));
  expect(await media.getMany([original.id, replacement.id, privateImage.id])).toMatchObject([
    { id: replacement.id },
  ]);
  await saved(content.withdraw(name, await read(live.id, "fr"), actor));
  expect(await media.getMany([replacement.id])).toEqual([]);
});

it("publishes only the scheduled image even after a new draft replaces it", async () => {
  const reviewed = await upload();
  const later = await upload();
  const draft = await saved(
    content.save(name, { locale: "en", data: { body: stops(reviewed.id) } }, actor),
  );
  const at = Date.now() + 60_000;
  const scheduled = await saved(content.schedule(name, { ...draft, at }, actor));
  await saved(content.save(name, { ...scheduled, data: { body: stops(later.id) } }, actor));
  await media.update(reviewed.id, {
    version: reviewed.version,
    alt: reviewed.alt,
    folder: reviewed.folder,
    archived: true,
  });
  expect(await media.getMany([reviewed.id])).toEqual([]);
  vi.setSystemTime(at);
  await content.drain(async () => true);
  expect(await media.getMany([reviewed.id, later.id])).toMatchObject([{ id: reviewed.id }]);
});

it("swaps hidden scheduled images only when the guarded publication commits", async () => {
  const { original, replacement, edit } = await draftImageReplacement();
  const translated = await upload();
  const privateImage = await upload();
  const reviewed = await saved(
    content.save(name, { ...edit, data: { ...edit.data, body: stops(translated.id) } }, actor),
  );
  const at = Date.now() + 60_000;
  const scheduled = await saved(content.schedule(name, { ...reviewed, at }, actor));
  const limited = makeContent(env.DB, {
    ...config,
    collections: { walks: { publishing: true, fields: { note: { type: "text" } } } },
  });
  await limited.initialize();
  const ids = [original.id, replacement.id, translated.id, privateImage.id];
  vi.setSystemTime(at);
  const batch = env.DB.batch.bind(env.DB);
  vi.spyOn(env.DB, "batch").mockImplementationOnce(async (statements) => {
    await saved(content.save(name, { ...scheduled, data: { map: privateImage.id } }, actor));
    return batch(statements);
  });
  await limited.drain(async () => true);
  expect(await media.getMany(ids)).toMatchObject([{ id: original.id }]);
  expect((await read(edit.id)).scheduledAt).toBe(at);

  await limited.drain(async () => true);
  expect(await media.getMany(ids)).toMatchObject([{ id: replacement.id }, { id: translated.id }]);
  expect((await read(edit.id)).data).toEqual({ map: privateImage.id });
});

it("keeps image visibility in sync when publishing races withdrawal", async () => {
  const { original, replacement, edit } = await draftImageReplacement();
  const [published, withdrawn] = await Promise.all([
    content.publish(name, edit, actor),
    content.withdraw(name, edit, actor),
  ]);
  expect([published.status, withdrawn.status].sort()).toEqual(["conflict", "saved"]);
  const current = await content.get(name, edit.id, {});
  const visible = await media.getMany([original.id, replacement.id]);
  expect(visible.map((item) => item.id)).toEqual(current ? [current.data.map] : []);
});

it("keeps the live image if another edit commits just before publication", async () => {
  const { original, replacement, edit } = await draftImageReplacement();
  const batch = env.DB.batch.bind(env.DB);
  vi.spyOn(env.DB, "batch").mockImplementationOnce(async (statements) => {
    await saved(content.save(name, { ...edit, data: { note: "Later edit" } }, actor));
    return batch(statements);
  });
  expect(await content.publish(name, edit, actor)).toEqual({ status: "conflict" });
  expect(await media.getMany([original.id, replacement.id])).toMatchObject([{ id: original.id }]);
});

it("commits the image swap with the publication even if D1 loses the reply", async () => {
  const { original, replacement, edit } = await draftImageReplacement();
  const batch = env.DB.batch.bind(env.DB);
  vi.spyOn(env.DB, "batch").mockImplementationOnce(async (statements) => {
    await batch(statements);
    throw new Error("Lost D1 reply");
  });
  await expect(content.publish(name, edit, actor)).rejects.toThrow("Lost D1 reply");
  expect(await content.publish(name, edit, actor)).toEqual({ status: "conflict" });
  expect((await content.get(name, edit.id, {}))?.data.map).toBe(replacement.id);
  expect(await media.getMany([original.id, replacement.id])).toMatchObject([
    { id: replacement.id },
  ]);
});
