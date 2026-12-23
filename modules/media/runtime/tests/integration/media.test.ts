import { env } from "cloudflare:workers";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { InvalidMedia, makeMedia } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      MEDIA: R2Bucket;
    }
  }
}

const media = makeMedia(env.DB, env.MEDIA);
const red =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
const black =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC";

function photo(name = "jetty.png") {
  return {
    original: new File([Uint8Array.fromBase64(red)], name, { type: "image/jpeg" }),
    small: new File([Uint8Array.fromBase64(black)], "small.png"),
    folder: "Harbour",
    alt: "Ferry at the jetty",
  };
}

beforeEach(() => media.initialize());
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("serves the detected file type and keeps original bytes out of previews and public reads", async () => {
  const entry = await media.upload(photo());
  const original = await media.file(entry.id, "original");
  expect(original.headers.get("Content-Type")).toBe("image/png");
  expect(original.headers.get("Content-Disposition")).toContain("attachment");
  expect(original.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(original.headers.get("Cache-Control")).toContain("no-store");
  expect(await original.bytes()).toEqual(Uint8Array.fromBase64(red));
  expect(await media.preview([entry.id])).toEqual({
    [entry.id]: { src: "data:image/png;base64," + black, alt: "Ferry at the jetty" },
  });
  expect((await media.file(entry.id, "large")).status).toBe(404);
  expect(await media.getMany([entry.id])).toEqual([]);
  expect((await media.read(entry.id, "small")).status).toBe(404);
});

it("archives without losing the image and rejects stale changes to a restored asset", async () => {
  const first = await media.upload(photo());
  const archived = await media.update(first.id, { ...first, archived: true });
  assert(archived);
  expect((await media.list()).items).toEqual([]);
  expect((await media.list({ archived: true })).items).toEqual([archived]);
  expect(await media.get(first.id)).toEqual(archived);
  const current = await media.update(first.id, {
    ...archived,
    archived: false,
    folder: "North",
    alt: "Eastern wharf",
  });
  assert(current);
  expect(await media.update(first.id, { ...first, alt: "A stale edit" })).toBeNull();
  expect((await media.list({ folder: "North", q: "WHARF" })).items).toEqual([current]);
  expect((await media.list({ folder: "Harbour" })).items).toEqual([]);
  const restored = await media.file(first.id, "small");
  expect(await restored.bytes()).toEqual(Uint8Array.fromBase64(black));
});

it("paginates same-time uploads once and rejects a cursor from a different search", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const ids = new Set<string>();
  for (let i = 1; i <= 26; i++) ids.add((await media.upload(photo(`Walk ${i}%.png`))).id);
  await media.upload(photo());
  const first = await media.list({ q: "%" });
  const cursor = first.nextCursor;
  assert(cursor);
  await expect(media.list({ cursor })).rejects.toBeInstanceOf(InvalidMedia);
  const last = await media.list({ q: "%", cursor });
  expect(last.nextCursor).toBeNull();
  const loaded = [...first.items, ...last.items].map((item) => item.id);
  expect(loaded).toHaveLength(26);
  expect(new Set(loaded)).toEqual(ids);
});

it("recovers R2 objects left by an interrupted upload without removing completed files", async () => {
  const complete = await media.upload(photo());
  const retained = await env.MEDIA.list();
  const put = env.MEDIA.put.bind(env.MEDIA);
  vi.spyOn(env.MEDIA, "put").mockImplementationOnce(async (...args) => {
    await put(...args);
    throw new Error("Lost upload acknowledgement");
  });
  await expect(media.upload(photo("unfinished.png"))).rejects.toThrow(
    "Lost upload acknowledgement",
  );
  expect((await media.list()).items).toEqual([complete]);
  await media.drain();
  expect((await env.MEDIA.list()).objects.length).toBeGreaterThan(retained.objects.length);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 25 * 60 * 60 * 1000);
  await media.drain();
  expect((await env.MEDIA.list()).objects).toHaveLength(retained.objects.length);
  expect(await (await media.file(complete.id, "small")).bytes()).toEqual(
    Uint8Array.fromBase64(black),
  );
});
