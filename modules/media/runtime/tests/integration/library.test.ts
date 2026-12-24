import type { MediaAsset } from "@repo/media-contract";
import { env } from "cloudflare:workers";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { open } from "../site.ts";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";

let site: Awaited<ReturnType<typeof open>>;
beforeEach(async () => {
  site = await open();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const photo = (name = "jetty.png") =>
  new File([Uint8Array.fromBase64(png)], name, { type: "image/jpeg" });
const add = (name?: string) => site.upload(photo(name), "Harbour", "Ferry at the jetty");

const edit = ({ id, version, alt, folder, archived }: MediaAsset) => ({
  id,
  version,
  alt,
  folder,
  archived,
});

it("serves the detected type to staff and nothing to the public", async () => {
  const image = await add();
  const original = await site.file(image.id, "original");
  expect(original.headers.get("Content-Type")).toBe("image/png");
  expect(original.headers.get("Content-Disposition")).toContain("attachment");
  expect(original.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(original.headers.get("Cache-Control")).toBe("private, no-cache");
  expect(await original.bytes()).toEqual(Uint8Array.fromBase64(png));
  expect((await site.file(image.id, "large")).status).toBe(404);
  expect(await site.getMany([image.id])).toEqual([]);
  expect((await site.read(image.id, "small")).status).toBe(404);
});

it("shows each image to the public only while another module's own page does", async () => {
  const [first, second] = [await add(), await add()];
  await site.pin(second.id);
  const [shown, ...rest] = await site.getMany([first.id, second.id]);
  expect(rest).toEqual([]);
  expect(shown).toEqual({
    id: second.id,
    width: 1,
    height: 1,
    alt: "Ferry at the jetty",
    variants: [{ size: "small", type: "image/webp", width: 1, height: 1 }],
  });
  expect((await site.read(first.id, "small")).status).toBe(404);
  const file = await site.read(second.id, "small");
  expect(file.headers.get("Content-Type")).toBe("image/webp");
  expect(new TextDecoder().decode((await file.bytes()).subarray(8, 12))).toBe("WEBP");
  expect((await site.read(second.id, "original")).status).toBe(404);
  await site.unpin(second.id);
  expect((await site.read(second.id, "small")).status).toBe(404);
  expect(await site.getMany([second.id])).toEqual([]);
});

it("answers a browser that has the image without its file, until the image is withdrawn", async () => {
  const { id } = await add();
  await site.pin(id);
  const first = await site.read(id, "small");
  const headers = { "If-None-Match": first.headers.get("ETag") ?? "" };
  expect(first.headers.get("Cache-Control")).toBe("private, no-cache");
  const get = vi.spyOn(env.FILES, "get").mockRejectedValue(new Error("The bucket is slow."));
  const again = await site.read(id, "small", headers);
  expect([again.status, await again.text()]).toEqual([304, ""]);
  await site.unpin(id);
  expect((await site.read(id, "small", headers)).status).toBe(404);
  get.mockRestore();
});

it("gives a private page small copies, and names the images it cannot find", async () => {
  const image = await add();
  const unknown = crypto.randomUUID();
  expect(await site.preview([image.id, unknown])).toEqual({
    [image.id]: {
      src: expect.stringMatching(/^data:image\/webp;base64,UklGR/u),
      alt: "Ferry at the jetty",
    },
  });
  expect(await site.missing([image.id, unknown])).toEqual([unknown]);
  expect((await site.read(image.id, "small")).status).toBe(404);
});

it("archives an image without losing it and refuses a stale edit", async () => {
  const first = await add();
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
  for (let i = 1; i <= 26; i++) ids.add((await add(`Walk ${i}%.png`)).id);
  await add();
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
  const complete = await add();
  const kept = (await env.FILES.list()).objects.length;
  const put = env.FILES.put.bind(env.FILES);
  vi.spyOn(env.FILES, "put").mockImplementationOnce(async (...args) => {
    await put(...args);
    throw new Error("Lost upload acknowledgement");
  });
  await expect(add("unfinished.png")).rejects.toThrow("Lost upload");
  expect((await site.library()).items).toEqual([complete]);
  await site.runSchedule("discard-unfinished-uploads");
  expect((await env.FILES.list()).objects.length).toBeGreaterThan(kept);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 25 * 60 * 60 * 1000);
  await site.runSchedule("discard-unfinished-uploads");
  expect((await env.FILES.list()).objects).toHaveLength(kept);
  expect((await site.file(complete.id, "small")).status).toBe(200);
});

it("names every file that a backup has to contain", async () => {
  await add();
  vi.spyOn(env.FILES, "put").mockRejectedValueOnce(new Error("Interrupted"));
  await expect(add("unfinished.png")).rejects.toThrow("Interrupted");
  const query = await env.DB.prepare(
    "SELECT query FROM runtime_files WHERE module = 'media'",
  ).first<string>("query");
  const needed = await env.DB.prepare(query ?? "").raw<[string]>();
  const { objects } = await env.FILES.list();
  expect(needed.map(([key]) => "media/" + key).sort()).toEqual(objects.map(({ key }) => key));
  expect(objects).toHaveLength(2);
});

it("lets staff who only see images browse, but not change, the library", () => {
  expect(site.permissionsOf("list")).toEqual(["media.browse", "media.manage"]);
  expect(site.permissionsOf("file")).toEqual(["media.browse", "media.manage"]);
  expect(site.permissionsOf("upload")).toEqual(["media.manage"]);
  expect(site.permissionsOf("update")).toEqual(["media.manage"]);
});
