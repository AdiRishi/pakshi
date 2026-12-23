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
afterEach(() => vi.useRealTimers());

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

it("refuses a missing image at its nested field path before a draft is saved", async () => {
  const result = await content.save(
    name,
    { locale: "en", data: { body: stops(crypto.randomUUID()) } },
    actor,
  );
  expect(result).toEqual({ status: "invalid", errors: { "body.0.data.details.image": "media" } });
});

it("revokes live links after a local schema reload removes the last image field", async () => {
  const image = await upload();
  const draft = await saved(content.save(name, { locale: "en", data: { map: image.id } }, actor));
  const live = await publish(draft);
  expect((await media.read(image.id, "small")).status).toBe(200);
  const updated = makeContent(
    env.DB,
    {
      ...config,
      collections: { walks: { publishing: true, fields: { note: { type: "text" } } } },
    },
    media,
  );
  await updated.initialize();
  await saved(updated.withdraw(name, live, actor));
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

it("keeps image visibility in sync when publishing races withdrawal", async () => {
  const original = await upload();
  const replacement = await upload();
  const live = await publish(
    await saved(content.save(name, { locale: "en", data: { map: original.id } }, actor)),
  );
  const next = await saved(content.save(name, { ...live, data: { map: replacement.id } }, actor));
  const [published, withdrawn] = await Promise.all([
    content.publish(name, next, actor),
    content.withdraw(name, next, actor),
  ]);
  expect([published.status, withdrawn.status].sort()).toEqual(["conflict", "saved"]);
  const current = await content.get(name, next.id, {});
  const visible = await media.getMany([original.id, replacement.id]);
  expect(visible.map((item) => item.id)).toEqual(current ? [current.data.map] : []);
});
