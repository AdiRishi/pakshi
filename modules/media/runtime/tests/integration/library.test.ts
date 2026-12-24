import type { MediaAsset } from "@repo/media-contract";
import { env } from "cloudflare:workers";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { open } from "../site.ts";

const red =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
const black =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC";

let site: Awaited<ReturnType<typeof open>>;
beforeEach(async () => {
  site = await open();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function photo(name = "jetty.png") {
  return {
    original: new File([Uint8Array.fromBase64(red)], name, { type: "image/jpeg" }),
    small: new File([Uint8Array.fromBase64(black)], "small.png"),
    folder: "Harbour",
    alt: "Ferry at the jetty",
  };
}

const edit = ({ id, version, alt, folder, archived }: MediaAsset) => ({
  id,
  version,
  alt,
  folder,
  archived,
});

it("serves the detected type to staff and nothing to the public", async () => {
  const image = await site.upload(photo());
  const original = await site.file(image.id, "original");
  expect(original.headers.get("Content-Type")).toBe("image/png");
  expect(original.headers.get("Content-Disposition")).toContain("attachment");
  expect(original.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(original.headers.get("Cache-Control")).toContain("no-store");
  expect(await original.bytes()).toEqual(Uint8Array.fromBase64(red));
  expect((await site.file(image.id, "large")).status).toBe(404);
  expect(await site.getMany([image.id])).toEqual([]);
  expect((await site.read(image.id, "small")).status).toBe(404);
});

it("shows each image to the public only while another module's own page does", async () => {
  const [first, second] = [await site.upload(photo()), await site.upload(photo())];
  await site.pin(second.id);
  const [shown, ...rest] = await site.getMany([first.id, second.id]);
  expect(rest).toEqual([]);
  expect(shown).toEqual({
    id: second.id,
    width: 1,
    height: 1,
    alt: "Ferry at the jetty",
    variants: [{ size: "small", type: "image/png", width: 1, height: 1 }],
  });
  expect((await site.read(first.id, "small")).status).toBe(404);
  const file = await site.read(second.id, "small");
  expect(await file.bytes()).toEqual(Uint8Array.fromBase64(black));
  expect((await site.read(second.id, "original")).status).toBe(404);
  await site.unpin(second.id);
  expect((await site.read(second.id, "small")).status).toBe(404);
  expect(await site.getMany([second.id])).toEqual([]);
});

it("gives a private page small copies, and names the images it cannot find", async () => {
  const image = await site.upload(photo());
  const unknown = crypto.randomUUID();
  expect(await site.preview([image.id, unknown])).toEqual({
    [image.id]: { src: "data:image/png;base64," + black, alt: "Ferry at the jetty" },
  });
  expect(await site.missing([image.id, unknown])).toEqual([unknown]);
  expect((await site.read(image.id, "small")).status).toBe(404);
});

it("archives an image without losing it and refuses a stale edit", async () => {
  const first = await site.upload(photo());
  const archived = await site.staff("update", { ...edit(first), archived: true });
  assert(archived.status === "saved");
  expect((await site.library()).items).toEqual([]);
  expect((await site.library({ archived: true })).items).toEqual([archived.image]);
  const restored = await site.staff("update", {
    ...edit(archived.image),
    archived: false,
    folder: "North",
    alt: "Eastern wharf",
  });
  assert(restored.status === "saved");
  expect(await site.staff("update", { ...edit(first), alt: "A stale edit" })).toEqual({
    status: "conflict",
  });
  const found = await site.library({ folder: "North", q: "WHARF" });
  expect(found).toEqual({ items: [restored.image], nextCursor: null, folders: ["North"] });
  expect((await site.library({ folder: "Harbour" })).items).toEqual([]);
  expect(await site.staff("get", { id: first.id })).toEqual(restored.image);
  expect(await site.staff("get", { id: "unknown" })).toBeNull();
});

it("lists uploads from the same moment once and refuses another search's cursor", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const ids = new Set<string>();
  for (let i = 1; i <= 26; i++) ids.add((await site.upload(photo(`Walk ${i}%.png`))).id);
  await site.upload(photo());
  const first = await site.library({ q: "%" });
  const cursor = first.nextCursor;
  assert(cursor);
  await expect(site.library({ cursor })).rejects.toThrow(/different query/u);
  const last = await site.library({ q: "%", cursor });
  expect(last.nextCursor).toBeNull();
  const loaded = [...first.items, ...last.items].map((item) => item.id);
  expect(loaded).toHaveLength(26);
  expect(new Set(loaded)).toEqual(ids);
});

it("removes the files of an interrupted upload after a day, and no others", async () => {
  const complete = await site.upload(photo());
  const kept = (await env.FILES.list()).objects.length;
  const put = env.FILES.put.bind(env.FILES);
  vi.spyOn(env.FILES, "put").mockImplementationOnce(async (...args) => {
    await put(...args);
    throw new Error("Lost upload acknowledgement");
  });
  await expect(site.upload(photo("unfinished.png"))).rejects.toThrow("Lost upload");
  expect((await site.library()).items).toEqual([complete]);
  await site.runSchedule("discard-unfinished-uploads");
  expect((await env.FILES.list()).objects.length).toBeGreaterThan(kept);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 25 * 60 * 60 * 1000);
  await site.runSchedule("discard-unfinished-uploads");
  expect((await env.FILES.list()).objects).toHaveLength(kept);
  expect(await (await site.file(complete.id, "small")).bytes()).toEqual(
    Uint8Array.fromBase64(black),
  );
});

it("lets staff who only see images browse, but not change, the library", () => {
  expect(site.permissionsOf("list")).toEqual(["media.browse", "media.manage"]);
  expect(site.permissionsOf("file")).toEqual(["media.browse", "media.manage"]);
  expect(site.permissionsOf("upload")).toEqual(["media.manage"]);
  expect(site.permissionsOf("update")).toEqual(["media.manage"]);
});
