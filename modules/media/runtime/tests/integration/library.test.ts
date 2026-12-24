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

const add = (name = "jetty.png") => {
  const photo = new File([Uint8Array.fromBase64(png)], name, { type: "text/html" });
  return site.upload(photo, "Harbour", "Ferry at the jetty");
};

it("gives staff the original as a download of the type it really has", async () => {
  const image = await add();
  const original = await site.file(image.id, "original");
  expect(original.headers.get("Content-Type")).toBe("image/png");
  expect(original.headers.get("Content-Disposition")).toContain("attachment");
  expect(original.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(await original.bytes()).toEqual(Uint8Array.fromBase64(png));
});

it("shows an image to the public only while another module's page does, and never its original", async () => {
  const [hidden, shown] = [await add(), await add()];
  await site.pin(shown.id);
  expect(await site.getMany([hidden.id, shown.id])).toEqual([
    {
      id: shown.id,
      width: 1,
      height: 1,
      alt: "Ferry at the jetty",
      variants: [{ size: "small", type: "image/webp", width: 1, height: 1 }],
    },
  ]);
  expect((await site.read(hidden.id, "small")).status).toBe(404);
  expect((await site.read(shown.id, "original")).status).toBe(404);
  const file = await site.read(shown.id, "small");
  expect(file.headers.get("Content-Type")).toBe("image/webp");
  const headers = { "If-None-Match": file.headers.get("ETag") ?? "" };
  expect((await site.read(shown.id, "small", headers)).status).toBe(304);
  await site.unpin(shown.id);
  expect((await site.read(shown.id, "small", headers)).status).toBe(404);
  expect(await site.getMany([shown.id])).toEqual([]);
});

it("archives and finds an image without losing it, and refuses a stale edit", async () => {
  const edit = ({ id, version, alt, folder, archived }: MediaAsset) => ({
    id,
    version,
    alt,
    folder,
    archived,
  });
  const first = await add();
  const archived = await site.staff("update", { ...edit(first), archived: true });
  assert(archived.status === "saved");
  expect((await site.library()).items).toEqual([]);
  expect((await site.library({ archived: true })).items).toEqual([archived.image]);
  const changes = { archived: false, folder: "North", alt: "Eastern wharf" };
  const restored = await site.staff("update", { ...edit(archived.image), ...changes });
  assert(restored.status === "saved");
  expect(await site.staff("update", { ...edit(first), alt: "A stale edit" })).toEqual({
    status: "conflict",
  });
  expect((await site.library({ folder: "North", q: "WHARF" })).items).toEqual([restored.image]);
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
  await site.runSchedule("discard-unfinished-uploads");
  expect((await env.FILES.list()).objects.length).toBeGreaterThan(kept);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 25 * 60 * 60 * 1000);
  await site.runSchedule("discard-unfinished-uploads");
  expect((await env.FILES.list()).objects).toHaveLength(kept);
  expect((await site.file(complete.id, "small")).status).toBe(200);
});

it("deletes an image and its files for good, once nothing needs it", async () => {
  const image = await add();
  const remove = () => site.staff("delete", { id: image.id, version: image.version });
  const used = {
    status: "used",
    by: [{ label: "Posters", title: "Regatta", open: "/posters/regatta" }],
  };
  await site.pin(image.id);
  expect(await remove()).toEqual(used);
  await site.unpin(image.id);
  await site.plan(image.id);
  expect((await site.read(image.id, "small")).status).toBe(404);
  expect(await remove()).toEqual(used);
  expect((await site.file(image.id, "original")).status).toBe(200);
  await site.unpin(image.id);

  vi.spyOn(env.FILES, "delete").mockRejectedValueOnce(new Error("The bucket is away"));
  await expect(remove()).rejects.toThrow("The bucket is away");
  expect(await remove()).toEqual({ status: "missing" });
  expect((await site.library()).items).toEqual([]);
  await site.runSchedule("discard-unfinished-uploads");
  expect((await env.FILES.list()).objects).toEqual([]);

  const other = await add();
  expect(await site.staff("delete", { id: other.id, version: other.version })).toEqual({
    status: "deleted",
  });
  expect((await env.FILES.list()).objects).toEqual([]);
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
  for (const name of ["list", "file"])
    expect(site.permissionsOf(name)).toEqual(["media.browse", "media.manage"]);
  for (const name of ["upload", "update"])
    expect(site.permissionsOf(name)).toEqual(["media.manage"]);
  expect(site.permissionsOf("delete")).toEqual(["media.delete"]);
});
