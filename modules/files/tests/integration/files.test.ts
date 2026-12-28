import { env } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import { openSite } from "../site.ts";

const image = { image: true };
const document = { image: false };
const owner = (id: string) => ({ collection: "sightings", id });

const decode = (base64: string) => Uint8Array.fromBase64(base64);
const png = () =>
  new File(
    [
      decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACAQAAAACx+ouKAAAADElEQVQI12NoYGgAAAIEAQEcETK/AAAAAElFTkSuQmCC",
      ),
    ],
    "owl.png",
    { type: "image/png" },
  );

async function scaled(width: number, height: number, format: "image/jpeg" | "image/png") {
  const larger = await env.IMAGES.input(png().stream())
    .transform({ width, height, fit: "cover" })
    .output({ format });
  return larger.response().bytes();
}

/** A photo that lies on its side, with the words `place` where a phone puts the location. */
async function phonePhoto(place: string) {
  const jpeg = await scaled(1000, 800, "image/jpeg");
  const list = [0, 42, 0, 0, 0, 8, 0, 1];
  const orientation = [0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0];
  const end = [0, 0, 0, 0];
  const text = new TextEncoder();
  const header = text.encode("Exif\0\0MM");
  const exif = [...header, ...list, ...orientation, ...end, ...text.encode(place)];
  const segment = Uint8Array.of(0xff, 0xe1, 0, exif.length + 2, ...exif);
  return new File([jpeg.slice(0, 2), segment, jpeg.slice(2)], "IMG_1.jpg", { type: "image/jpeg" });
}

it.each([
  ["public", "public, max-age=3600, stale-while-revalidate=604800"],
  ["private", "private, no-cache"],
] as const)(
  "lets a browser revalidate a %s picture without downloading it again",
  async (access, policy) => {
    const site = await openSite();
    const asha = site.browser({ guest: "asha" });
    const file = await asha.describe(await asha.save(png(), image), access);
    assert(file);
    const first = await asha.open(file.url);
    expect(first.status).toBe(200);
    expect(first.headers.get("Cache-Control")).toBe(policy);
    const tag = first.headers.get("ETag");
    assert(tag);
    const checked = await asha.open(file.url, { "If-None-Match": tag });
    expect(checked.status).toBe(304);
    expect(checked.body).toBeNull();
    expect(checked.headers.get("ETag")).toBe(tag);
    expect(checked.headers.get("Cache-Control")).toBe(policy);
  },
);

it("opens a private file for a day, and only in the browser that asked", async () => {
  const site = await openSite();
  const asha = site.browser({ guest: "asha" });
  const id = await asha.save(png(), image);
  const file = await asha.describe(id, "private");
  assert(file);
  const opened = await asha.open(file.url);
  expect(opened.status).toBe(200);
  const tag = opened.headers.get("ETag");
  assert(tag);
  // She keeps her page open while she signs in.
  expect((await site.browser({ guest: "asha", session: "new" }).open(file.url)).status).toBe(200);

  expect((await site.browser({ guest: "ravi" }).open(file.url)).status).toBe(403);
  expect((await site.browser({}).open(file.url)).status).toBe(403);
  expect((await asha.open(new URL(file.url, "https://x").pathname)).status).toBe(403);

  site.setTime("2027-05-02T09:59:59Z");
  expect((await asha.open(file.url)).status).toBe(200);
  site.setTime("2027-05-02T10:00:00Z");
  expect((await asha.open(file.url, { "If-None-Match": tag })).status).toBe(403);
});

it("opens a private file for the member of staff who asked", async () => {
  const site = await openSite();
  const rights = { permissions: [], hasAuthenticator: false, passedSecondStep: false };
  const mira = site.browser({
    staff: {
      id: "1",
      name: "Mira",
      email: "mira@birds.example",
      ...rights,
      language: "en",
    },
  });
  const jon = site.browser({
    staff: { id: "2", name: "Jon", email: "jon@birds.example", ...rights, language: "en" },
  });
  const file = await mira.describe(await mira.save(png(), image), "private");
  assert(file);
  expect((await mira.open(file.url)).status).toBe(200);
  expect((await jon.open(file.url)).status).toBe(403);
});

it("reads the words of a file only until something uses it", async () => {
  const site = await openSite();
  const mira = site.browser({ guest: "mira" });
  const letter = await mira.save(new File(["Dear Olga"], "letter.txt"), document);
  expect(new TextDecoder().decode(await site.readBytes(letter))).toBe("Dear Olga");
  await site.use(owner("application"), [letter]);
  expect(await site.readBytes(letter)).toBeUndefined();
});

it("refuses a page that is called a picture", async () => {
  const site = await openSite();
  const visitor = site.browser({ guest: "asha" });
  const page = new File(["<html><script>alert(1)</script></html>"], "owl.png", {
    type: "image/png",
  });
  await expect(visitor.save(page, image)).rejects.toMatchObject({ code: "invalid" });
});

it("sends an uploaded page as a download that can't run", async () => {
  const site = await openSite();
  const visitor = site.browser({ guest: "asha" });
  const page = new File(["<script>alert(1)</script>"], "réponse.html", { type: "text/html" });
  const file = await visitor.describe(await visitor.save(page, document), "public");
  assert(file);
  const { headers } = await visitor.open(file.url);
  expect(headers.get("Content-Type")).toBe("application/octet-stream");
  expect(headers.get("Content-Disposition")).toBe("attachment; filename*=UTF-8''r%C3%A9ponse.html");
  expect(headers.get("Content-Security-Policy")).toMatch(/^sandbox;/u);
  expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
});

it("keeps a shared file until its last owner is gone, and an unused one for a day", async () => {
  const site = await openSite();
  const visitor = site.browser({ guest: "asha" });
  const shared = await visitor.save(png(), image);
  const unused = await visitor.save(png(), image);
  await site.use(owner("first"), [shared]);
  await site.use(owner("second"), [shared]);
  await site.cleanUp();
  expect(await visitor.describe(unused, "public")).toBeDefined();

  site.setTime("2027-05-02T10:00:00Z");
  await site.use(owner("first"), []);
  await site.cleanUp();
  expect(await visitor.describe(unused, "public")).toBeUndefined();
  const file = await visitor.describe(shared, "public");
  assert(file);
  expect((await visitor.open(file.url)).status).toBe(200);

  await site.use(owner("second"), []);
  await site.cleanUp();
  site.setTime("2027-05-03T10:00:00Z");
  await site.cleanUp();
  expect((await visitor.open(file.url)).status).toBe(404);
  expect(await env.FILES.head(`files/${shared}`)).not.toBeNull();
  site.setTime("2027-05-11T10:00:00Z");
  await site.cleanUp();
  expect(await env.FILES.head(`files/${shared}`)).toBeNull();
  expect(await env.FILES.head(`files/${unused}`)).toBeNull();
});

it("takes the files of an erased record away at once, and leaves those of others", async () => {
  const site = await openSite();
  const visitor = site.browser({ guest: "asha" });
  const [own, shared] = [await visitor.save(png(), image), await visitor.save(png(), image)];
  await site.use(owner("first/photo"), [own]);
  await site.use(owner("first/other"), [shared]);
  await site.use(owner("second/photo"), [shared]);
  const file = await visitor.describe(own, "public");
  assert(file);

  await site.erase("sightings", "first");
  expect((await visitor.open(file.url)).status).toBe(404);
  await site.cleanUp();
  expect(await env.FILES.head(`files/${own}`)).toBeNull();
  expect(await env.FILES.head(`files/${shared}`)).not.toBeNull();
});

it("serves a public file without its bucket until staff delete it", async () => {
  const site = await openSite();
  const visitor = site.browser({});
  const id = await visitor.save(new File(["Open at dawn"], "hours.txt"), document);
  await site.keep(id);
  const file = await visitor.describe(id, "public");
  assert(file);
  const first = await visitor.open(file.url);
  expect(new TextDecoder().decode(await first.bytes())).toBe("Open at dawn");
  await env.FILES.delete(`files/${id}`);
  const second = await visitor.open(file.url);
  expect(new TextDecoder().decode(await second.bytes())).toBe("Open at dawn");
  expect(second.headers.get("Cache-Control")).toBe(
    "public, max-age=3600, stale-while-revalidate=604800",
  );
  await site.delete(id);
  expect((await visitor.open(file.url)).status).toBe(404);
});

it("sends the part of a video that a player asks for", async () => {
  const site = await openSite();
  const visitor = site.browser({ guest: "asha" });
  const video = new File(["0123456789"], "owl.mp4", { type: "video/mp4" });
  const file = await visitor.describe(await visitor.save(video, document), "private");
  assert(file);
  const part = async (range: string) => {
    const response = await visitor.open(file.url, { Range: range });
    const text = new TextDecoder().decode(await response.bytes());
    return [response.status, response.headers.get("Content-Range"), text];
  };
  expect(await part("bytes=2-4")).toEqual([206, "bytes 2-4/10", "234"]);
  expect(await part("bytes=7-")).toEqual([206, "bytes 7-9/10", "789"]);
  expect(await part("bytes=-2")).toEqual([206, "bytes 8-9/10", "89"]);
  expect(await part("bytes=10-")).toEqual([416, "bytes */10", ""]);
});

it("removes the place from a phone's photo and sends it upright in a smaller width", async () => {
  const site = await openSite();
  const visitor = site.browser({ guest: "asha" });
  const id = await visitor.save(await phonePhoto("nest at 51.4778, -0.0014"), image);
  const file = await visitor.describe(id, "public");
  assert(file);
  expect(file).toMatchObject({ type: "image/jpeg", width: 800, height: 1000 });
  const original = await (await visitor.open(file.url)).bytes();
  expect(new TextDecoder("latin1").decode(original)).not.toContain("51.4778");

  const small = await visitor.open(`${file.url}?width=320`);
  assert(small.body);
  expect(await env.IMAGES.info(small.body)).toMatchObject({
    format: "image/webp",
    width: 320,
    height: 400,
  });
  expect((await visitor.open(`${file.url}?width=321`)).status).toBe(400);
});

it("delivers the resized photo even when the bucket refuses to store the copy", async () => {
  const site = await openSite();
  const visitor = site.browser({});
  const file = await visitor.describe(
    await visitor.save(await phonePhoto("nest"), image),
    "public",
  );
  assert(file);
  site.unavailable.add("put");
  const small = await visitor.open(`${file.url}?width=320`);
  expect([small.status, small.headers.get("Content-Type")]).toEqual([200, "image/webp"]);
  assert(small.body);
  expect(await env.IMAGES.info(small.body)).toMatchObject({
    format: "image/webp",
    width: 320,
    height: 400,
  });
  expect(await env.FILES.head(`files/${file.id}/320`)).toBeNull();
});

it("lets go of everything that a record used in any of its fields, and of nothing else", async () => {
  const site = await openSite();
  const id = await site.browser({}).save(png(), image);
  const users = ["one", "one/photo:image", "one0", "two/photo:image"].map(owner);
  for (const user of users) await site.use(user, [id]);
  await site.use({ collection: "visits", id: "one" }, [id]);
  await site.forget("sightings", ["one", "none"]);
  const left = (await site.usersOf(id)).map((user) => `${user.owner.collection} ${user.owner.id}`);
  expect(new Set(left)).toEqual(
    new Set(["sightings one0", "sightings two/photo:image", "visits one"]),
  );
});

it("puts another picture behind the same ID, and keeps the former one for a month", async () => {
  const site = await openSite();
  const visitor = site.browser({});
  const page = { collection: "pages", id: "home/draft" };
  const owl = await visitor.save(png(), image);
  await site.use(page, [owl]);
  await site.keep(owl);
  const before = await visitor.describe(owl, "public");
  assert(before);
  expect((await visitor.open(before.url)).status).toBe(200);
  site.setTime("2027-05-01T11:00:00Z");
  const other = new File([await scaled(20, 10, "image/png")], "kite.png", { type: "image/png" });
  const kite = await visitor.save(other, image);
  await site.replace(owl, kite);

  const now = await visitor.describe(owl, "public");
  expect(now).toMatchObject({
    name: "kite.png",
    width: 20,
    replacedAt: Date.parse("2027-05-01T11:00:00Z"),
  });
  expect((await visitor.open(now?.url ?? "")).status).toBe(200);
  // An email of last week still has this address.
  const moved = await visitor.open(before.url);
  expect([moved.status, moved.headers.get("Location")]).toEqual([302, now?.url]);
  const { former } = await site.open(owl);
  await site.bringBack(owl, former[0]?.id ?? "");
  expect(await visitor.describe(owl, "public")).toEqual(before);

  site.setTime("2027-06-01T10:00:00Z");
  await site.cleanUp();
  // Whoever copied its address meets what stands there now.
  const old = await visitor.open(`${now?.url}?width=640`);
  expect([old.status, old.headers.get("Location")]).toEqual([302, `${before.url}?width=640`]);
  expect((await visitor.open(before.url)).status).toBe(200);
  await site.use({ collection: "pages", id: "home/draft" }, []);
  await site.delete(owl);
  expect((await visitor.open(now?.url ?? "")).status).toBe(404);
});

it("deletes a file of the website only when staff say so and nothing needs it", async () => {
  const site = await openSite();
  const visitor = site.browser({});
  const owl = await visitor.save(png(), image);
  const page = { collection: "pages", id: "home/draft" };
  await site.use(page, [owl]);
  await site.use({ collection: "pages", id: "home/version/1", isWeak: true }, [owl]);
  await site.keep(owl);
  await expect(site.delete(owl)).rejects.toMatchObject({ code: "in_use" });

  await site.use(page, []);
  site.setTime("2027-08-01T10:00:00Z");
  await site.cleanUp();
  expect(await visitor.describe(owl, "public")).toBeDefined();
  await site.delete(owl);
  expect(await visitor.describe(owl, "public")).toBeUndefined();
});

const staff = {
  id: "mira",
  name: "Mira",
  email: "mira@birds.example",
  permissions: [],
  hasAuthenticator: false,
  passedSecondStep: false,
  language: "en",
} as const;

const song = new File(["birds singing"], "owl.mp3", { type: "audio/mpeg" });
const start = {
  name: song.name,
  type: song.type,
  bytes: song.size,
  modified: song.lastModified,
  accepts: { image: false, types: null, maxMb: null },
};

it("keeps an interrupted join out of the library and cannot finish it after cancellation", async () => {
  const site = await openSite();
  const { call, put } = site.staff(staff);
  const { id } = await call("files.start_upload", start);
  expect((await put(id, song)).status).toBe(200);
  site.unavailable.add("head");
  await expect(call("files.finish_upload", { id })).rejects.toThrow("R2 unavailable");
  site.unavailable.delete("head");
  await call("files.cancel_upload", { id });
  await expect(call("files.finish_upload", { id })).rejects.toMatchObject({ code: "not_found" });
  expect(await site.browser({ staff }).describe(id, "private")).toBeUndefined();
});

it("starts fresh after six days even if cleanup has not run", async () => {
  const site = await openSite();
  const { call, put } = site.staff(staff);
  const { id } = await call("files.start_upload", start);
  expect((await put(id, song)).status).toBe(200);
  site.setTime("2027-05-07T10:00:00Z");
  const fresh = await call("files.start_upload", start);
  expect(fresh.id).not.toBe(id);
  expect(fresh.arrived).toEqual([]);
  await expect(call("files.finish_upload", { id })).rejects.toMatchObject({ code: "not_found" });
});

it("recovers a joined picture when the first attempt to read it fails", async () => {
  const site = await openSite();
  const { call, put } = site.staff(staff);
  const file = png();
  const { id } = await call("files.start_upload", {
    name: file.name,
    type: file.type,
    bytes: file.size,
    modified: file.lastModified,
    accepts: { image: true, types: null, maxMb: null },
  });
  expect((await put(id, file)).status).toBe(200);
  site.unavailable.add("get");
  await expect(call("files.finish_upload", { id })).rejects.toThrow("R2 unavailable");
  site.unavailable.delete("get");
  const browser = site.browser({ staff });
  expect(await browser.describe(id, "private")).toBeUndefined();
  const saved = await call("files.finish_upload", { id });
  expect(saved).toMatchObject({ id, width: 1, height: 2 });
  expect(await (await browser.open(saved.url)).arrayBuffer()).toEqual(await file.arrayBuffer());
});

it("removes a rejected multipart picture from the bucket", async () => {
  const site = await openSite();
  const { call, put } = site.staff(staff);
  const { id } = await call("files.start_upload", {
    ...start,
    name: "owl.png",
    type: "image/png",
    accepts: { ...start.accepts, image: true },
  });
  expect((await put(id, song)).status).toBe(200);
  await expect(call("files.finish_upload", { id })).rejects.toMatchObject({ code: "invalid" });
  expect(await site.browser({ staff }).describe(id, "private")).toBeUndefined();
  site.setTime("2027-05-02T10:00:00Z");
  await site.cleanUp();
  expect(await env.FILES.head("files/" + id)).toBeNull();
});

it("checks the reader before serving a private range or a cached resized image", async () => {
  const site = await openSite();
  const visitor = site.browser({ guest: "mira" });
  const stranger = site.browser({ guest: "jon" });
  const photo = await visitor.save(await phonePhoto("nest"), image);
  const file = await visitor.describe(photo, "private");
  assert(file);
  const resized = file.url + "&width=320";
  const response = await visitor.open(resized);
  expect(response.headers.get("Content-Type")).toBe("image/webp");
  expect(response.headers.get("Cache-Control")).toBe("private, no-cache");
  expect((await stranger.open(resized)).status).toBe(403);
  const range = { Range: "bytes=0-3" };
  expect((await visitor.open(file.url, range)).status).toBe(206);
  expect((await stranger.open(file.url, range)).status).toBe(403);
});

it("refuses an impossible size before opening a multipart upload", async () => {
  const site = await openSite();
  await expect(
    site.staff(staff).call("files.start_upload", { ...start, bytes: -1 }),
  ).rejects.toMatchObject({ code: "invalid" });
});
