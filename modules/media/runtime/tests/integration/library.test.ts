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
  return site.upload(photo, { folder: "Harbour", alt: "Ferry at the jetty" });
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
      name: "jetty.png",
      type: "image/png",
      bytes: 69,
      width: 1,
      height: 1,
      alt: "Ferry at the jetty",
      variants: [{ size: "small", type: "image/webp", width: 1, height: 1 }],
    },
  ]);
  expect((await site.read(`public/${hidden.id}/small`)).status).toBe(404);
  expect((await site.read(`public/${shown.id}/original`)).status).toBe(404);
  const file = await site.read(`public/${shown.id}/small`);
  expect(file.headers.get("Content-Type")).toBe("image/webp");
  const headers = { "If-None-Match": file.headers.get("ETag") ?? "" };
  expect((await site.read(`public/${shown.id}/small`, headers)).status).toBe(304);
  await site.unpin(shown.id);
  expect((await site.read(`public/${shown.id}/small`, headers)).status).toBe(404);
  expect(await site.getMany([shown.id])).toEqual([]);
});

const xray = () =>
  site.upload(new File(["%PDF-1.7"], "Ada's X-ray.pdf", { type: "application/pdf" }), {
    folder: "Patients",
    private: true,
  });

it("hands out a private file only through the site's code, whatever uses it", async () => {
  const { id } = await xray();
  await site.pin(id);
  expect((await site.read(`public/${id}/original`)).status).toBe(404);
  expect(await site.getMany([id])).toEqual([]);
  const shown = await site.read(`private/${id}/original`);
  expect(await shown.text()).toBe("%PDF-1.7");
  expect(shown.headers.get("Content-Disposition")).toBe(
    "inline; filename*=UTF-8''Ada%27s%20X-ray.pdf",
  );
  const saved = await site.read(`private/${id}/original?download=`);
  expect(saved.headers.get("Content-Disposition")).toContain("attachment");
  const jetty = await add();
  expect((await site.read(`private/${jetty.id}/original`)).status).toBe(404);
});

it("hides private files from staff who may only see the others", async () => {
  const { id } = await xray();
  const jetty = await add();
  const editor = ["media.browse", "media.manage"];
  const page = await site.staff("list", {}, editor);
  expect([page.items.map((item) => item.id), page.folders]).toEqual([[jetty.id], ["Harbour"]]);
  expect(await site.staff("get", { id }, editor)).toBeNull();
  expect((await site.file(id, "original", editor)).status).toBe(404);
  await expect(site.staff("finish", { id, parts: ["1"] }, editor)).rejects.toThrow("has ended");
  const details = { name: "b.pdf", type: "", bytes: 1, folder: "", alt: "", private: true };
  await expect(site.staff("start", details, editor)).rejects.toThrow("media.private");
  expect((await site.library()).items).toHaveLength(2);
});

it("never opens a web page on the site's address", async () => {
  const page = new File(["<script>steal()</script>"], "offer.html", { type: "text/html" });
  const { id } = await site.upload(page);
  await site.pin(id);
  const { headers } = await site.read(`public/${id}/original`);
  expect(headers.get("Content-Disposition")).toContain("attachment");
  expect(headers.get("Content-Security-Policy")).toContain("sandbox");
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
  expect((await site.library({ archived: true })).items).toEqual([archived.file]);
  const changes = { archived: false, folder: "North", alt: "Eastern wharf" };
  const restored = await site.staff("update", { ...edit(archived.file), ...changes });
  assert(restored.status === "saved");
  expect(await site.staff("update", { ...edit(first), alt: "A stale edit" })).toEqual({
    status: "conflict",
  });
  expect((await site.library({ folder: "North", q: "WHARF" })).items).toEqual([restored.file]);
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
  expect((await site.read(`public/${image.id}/small`)).status).toBe(404);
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
  const { id } = await add();
  vi.spyOn(env.FILES, "put").mockRejectedValueOnce(new Error("Interrupted"));
  await expect(add("unfinished.png")).rejects.toThrow("Interrupted");
  const query = await env.DB.prepare(
    "SELECT query FROM runtime_files WHERE module = 'media'",
  ).first<string>("query");
  const needed = await env.DB.prepare(query ?? "").raw<[string]>();
  expect(needed.map(([key]) => key).sort()).toEqual([`${id}/original`, `${id}/small`]);
});

it("lets staff who only see images browse, but not change, the library", () => {
  for (const name of ["list", "file"])
    expect(site.permissionsOf(name)).toEqual(["media.browse", "media.manage"]);
  for (const name of ["start", "part", "finish", "update"])
    expect(site.permissionsOf(name)).toEqual(["media.manage"]);
  expect(site.permissionsOf("delete")).toEqual(["media.delete"]);
});
