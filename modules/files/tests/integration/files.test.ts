import { env } from "cloudflare:workers";
import { imageSize } from "image-size";
import { assert, expect, it } from "vitest";

import { png } from "../png.ts";
import { openSite } from "../site.ts";

const image = { image: true };
const document = { image: false };
const owner = (id: string) => ({ collection: "sightings", id });

async function scaled(width: number, height: number, format: "image/jpeg" | "image/png") {
  const larger = await env.IMAGES.input(png().stream())
    .transform({ width, height, fit: "cover" })
    .output({ format });
  return larger.response().bytes();
}

// EXIF stores degrees, minutes and seconds as three fractions. Greenwich, 51°28′40″ N, 0°0′5″ W.
const latitude = "00000033000000010000001c000000010000002800000001";
const longitude = "000000000000000100000000000000010000000500000001";

async function phonePhoto(place: string) {
  const jpeg = await scaled(1000, 800, "image/jpeg");
  const metadata = Uint8Array.fromHex(
    "4d4d002a000000080002" +
      "011200030000000100060000" + // Orientation 6
      "882500040000000100000026" + // GPS directory at byte 38
      "00000000" +
      "0005" +
      "000000010000000402030000" + // GPS version 2.3
      "00010002000000024e000000" + // North
      "000200050000000300000068" + // Latitude at byte 104
      "000300020000000257000000" + // West
      "000400050000000300000080" + // Longitude at byte 128
      "00000000" +
      latitude +
      longitude,
  );
  const text = new TextEncoder();
  const exif = [...text.encode("Exif\0\0"), ...metadata, ...text.encode(place)];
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

const staff = {
  id: "mira",
  name: "Mira",
  email: "mira@birds.example",
  permissions: [],
  hasAuthenticator: false,
  passedSecondStep: false,
  language: "en",
} as const;

it("lets only the requesting staff member preview a private file for one hour", async () => {
  const site = await openSite();
  const mira = site.browser({ staff });
  const jon = site.browser({
    staff: { ...staff, id: "jon", name: "Jon", email: "jon@birds.example" },
  });
  const file = await mira.describe(await mira.save(png(), image), "private");
  assert(file);
  expect((await jon.open(file.url)).status).toBe(403);
  site.setTime("2027-05-01T10:59:59Z");
  expect(await (await mira.open(file.url)).arrayBuffer()).toEqual(await png().arrayBuffer());
  site.setTime("2027-05-01T11:00:00Z");
  expect((await mira.open(file.url)).status).toBe(403);
});

it("reads the words of a file only until something uses it", async () => {
  const site = await openSite();
  const mira = site.browser({ guest: "mira" });
  const letter = await mira.save(new File(["Dear Olga"], "letter.txt"), document);
  expect(new TextDecoder().decode(await site.readBytes(letter))).toBe("Dear Olga");
  await site.use(owner("application"), [letter]);
  expect(await site.readBytes(letter)).toBeUndefined();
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

it("withdraws erased photos at once and retries removal of originals and copies without losing shared photos", async () => {
  const site = await openSite();
  const visitor = site.browser({ guest: "asha" });
  const own = await visitor.save(await phonePhoto("nest"), image);
  const shared = await visitor.save(png(), image);
  await site.use(owner("first/photo"), [own]);
  await site.use(owner("first/other"), [shared]);
  await site.use(owner("second/photo"), [shared]);
  const file = await visitor.describe(own, "private");
  assert(file);

  const published = await visitor.describe(own, "public");
  assert(published);
  expect((await visitor.open(published.url)).status).toBe(200);
  const small = `${file.url}&width=320`;
  expect((await visitor.open(small)).headers.get("Content-Type")).toBe("image/webp");
  expect(await env.FILES.head(`files/${own}/320`)).not.toBeNull();
  await site.erase("sightings", "first");
  expect((await visitor.open(file.url)).status).toBe(404);
  expect((await visitor.open(published.url)).status).toBe(404);
  expect((await visitor.open(small)).status).toBe(404);
  site.unavailable.add("delete");
  await expect(site.cleanUp()).rejects.toThrow("R2 unavailable");
  site.unavailable.delete("delete");
  await site.cleanUp();
  expect(await env.FILES.head(`files/${own}`)).toBeNull();
  expect(await env.FILES.head(`files/${own}/320`)).toBeNull();
  const survivor = await visitor.describe(shared, "private");
  assert(survivor);
  expect(await (await visitor.open(survivor.url)).arrayBuffer()).toEqual(await png().arrayBuffer());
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
  site.unavailable.add("get");
  const second = await visitor.open(file.url);
  expect(new TextDecoder().decode(await second.bytes())).toBe("Open at dawn");
  expect(second.headers.get("Cache-Control")).toBe(
    "public, max-age=3600, stale-while-revalidate=604800",
  );
  await site.delete([id]);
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
  expect(imageSize(original)).toMatchObject({ width: 1000, height: 800, orientation: 6 });
  const bytes = original.toHex();
  // A GPS directory pointer (tag 0x8825, one LONG) in either TIFF byte order.
  expect(bytes).not.toMatch(/8825000400000001|2588040001000000/);
  expect(bytes).not.toContain(latitude);
  expect(bytes).not.toContain(longitude);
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

it("keeps old picture links working after the 30-day restore window closes", async () => {
  const site = await openSite();
  const visitor = site.browser({});
  const page = { collection: "pages", id: "home/draft" };
  const owl = await visitor.save(png(), image);
  await site.use(page, [owl]);
  await site.keep(owl);
  const before = await visitor.describe(owl, "public");
  assert(before);
  expect(await (await visitor.open(before.url)).arrayBuffer()).toEqual(await png().arrayBuffer());
  site.setTime("2027-05-01T11:00:00Z");
  const other = new File([await scaled(20, 10, "image/png")], "kite.png", { type: "image/png" });
  const kite = await visitor.save(other, image);
  await site.replace(owl, kite);

  const now = await visitor.describe(owl, "public");
  assert(now);
  expect(now).toMatchObject({
    name: "kite.png",
    width: 20,
    replacedAt: Date.parse("2027-05-01T11:00:00Z"),
  });
  expect(await (await visitor.open(now.url)).arrayBuffer()).toEqual(await other.arrayBuffer());
  const moved = await visitor.open(before.url);
  expect([moved.status, moved.headers.get("Location")]).toEqual([302, now.url]);
  const {
    former: [original],
  } = await site.open(owl);
  assert(original);
  await site.bringBack(owl, original.id);
  expect(await visitor.describe(owl, "public")).toEqual(before);

  site.setTime("2027-05-31T10:59:59Z");
  await site.cleanUp();
  expect((await site.open(owl)).former).toMatchObject([
    { id: kite, name: "kite.png", until: Date.parse("2027-05-31T11:00:00Z") },
  ]);
  site.setTime("2027-05-31T11:00:00Z");
  await site.cleanUp();
  expect((await site.open(owl)).former).toEqual([]);
  await expect(site.bringBack(owl, kite)).rejects.toMatchObject({ code: "not_found" });
  site.setTime("2027-06-08T11:00:00Z");
  await site.cleanUp();
  expect(await env.FILES.head(`files/${kite}`)).toBeNull();
  const old = await visitor.open(`${now.url}?width=640`);
  expect([old.status, old.headers.get("Location")]).toEqual([302, `${before.url}?width=640`]);
  expect(await (await visitor.open(before.url)).arrayBuffer()).toEqual(await png().arrayBuffer());
  await site.use(page, []);
  const online = { collection: "pages", id: "home/online" };
  await site.use(online, [], [now.url]);
  await expect(site.delete([owl])).rejects.toMatchObject({ code: "in_use" });
  await site.use(online, []);
  await site.delete([owl]);
  expect((await visitor.open(now.url)).status).toBe(404);
});

it("stops offering an expired file for preview or restore even when cleanup is late", async () => {
  const site = await openSite();
  const mira = site.browser({ staff });
  const id = await mira.save(new File(["dawn"], "hours.txt"), document);
  await site.keep(id);
  await site.replace(id, await mira.save(new File(["sunset"], "hours.txt"), document));

  site.setTime("2027-05-31T09:59:59Z");
  const {
    medium,
    former: [previous],
  } = await site.open(id, { staff });
  assert(previous);
  expect(new TextDecoder().decode(await (await mira.open(previous.url)).bytes())).toBe("dawn");
  expect((await site.list()).size.bytes).toBe(10);

  site.setTime("2027-05-31T10:00:00Z");
  expect((await site.open(id, { staff })).former).toEqual([]);
  expect((await site.list()).size.bytes).toBe(6);
  const moved = await mira.open(previous.url);
  expect([moved.status, moved.headers.get("Location")]).toEqual([302, medium.url]);
  await expect(site.bringBack(id, previous.id)).rejects.toMatchObject({ code: "not_found" });
});

it("finds library photos whose names or descriptions have accents, however staff type them", async () => {
  const site = await openSite();
  const visitor = site.browser({});
  // A Mac writes the accent of a file name as a character of its own.
  const named = new File([await png().arrayBuffer()], "École.png".normalize("NFD"), {
    type: "image/png",
  });
  const school = await visitor.save(named, image);
  await site.keep(school, { en: "The gate" });
  const beach = await visitor.save(png(), image);
  await site.keep(beach, { en: "Été à la plage" });
  const found = async (search: string) => (await site.list({ search })).items.map(({ id }) => id);
  for (const typed of ["école", "ECOLE", "gate"]) expect(await found(typed)).toEqual([school]);
  for (const typed of ["été à", "ete a la"]) expect(await found(typed)).toEqual([beach]);
  expect(await found("gate été")).toEqual([]);
});

it("keeps the search in step when staff rename, describe, replace and bring back a photo", async () => {
  const site = await openSite();
  const visitor = site.browser({});
  const owl = await visitor.save(png(), image);
  const found = async (search: string) => (await site.list({ search })).items.map(({ id }) => id);

  await site.keep(owl, { en: "A barn owl" });
  // A page in another language adds its words, and doesn't change the ones that are there.
  await site.keep(owl, { fr: "Une chouette effraie", en: "A snowy owl" });
  for (const words of ["barn", "chouette"]) expect(await found(words)).toEqual([owl]);
  expect(await found("snowy")).toEqual([]);

  await site.change(owl, "Étang.png", { en: "The pond" });
  for (const words of ["etang", "pond"]) expect(await found(words)).toEqual([owl]);
  expect(await found("barn")).toEqual([]);
  // Nothing changes in how it is found.
  await site.change(owl, "etang.png", { en: "the pond" });
  for (const words of ["Étang", "Pond"]) expect(await found(words)).toEqual([owl]);

  const kite = await visitor.save(new File([png()], "Kite.png", { type: "image/png" }), image);
  await site.replace(owl, kite, { en: "A red kite" });
  for (const words of ["kite.png", "red"]) expect(await found(words)).toEqual([owl]);
  expect(await found("etang")).toEqual([]);
  await site.bringBack(owl, owl);
  for (const words of ["etang", "pond"]) expect(await found(words)).toEqual([owl]);
  expect(await found("kite")).toEqual([]);
});

it("finds photos that an earlier Runtime saved, renamed or had in its backup", async () => {
  const earlier = await openSite(undefined, { isEarlier: true });
  const write = (statement: string) =>
    earlier.inObject(({ sql }) => void sql.exec(statement).toArray());
  await write(`WITH RECURSIVE numbers (n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < 1001)
    INSERT INTO files (id, public_id, object, name, type, bytes, width, height, added_at, uploaded_at, in_library, alt)
    SELECT 'photo-' || n, 'public-' || n, 'photo-' || n, 'Église ' || n || '.png', 'image/png', 1, 1, 1, n, n, 1,
      '{"fr":"Vue de la tour"}' FROM numbers`);

  const updated = await openSite(undefined, { inObject: earlier.inObject });
  const count = async (site: typeof updated, search: string) =>
    (await site.list({ search, total: true })).total;
  expect(await count(updated, "eglise")).toBe(1001);
  expect(await count(updated, "VUE DE")).toBe(1001);

  // The old Runtime can still serve Studio between preparation and activation.
  await write(`UPDATE files SET name = 'Musée.png' WHERE id = 'photo-8'`);
  expect((await updated.list({ search: "musee" })).items).toMatchObject([{ id: "photo-8" }]);
  expect(await count(updated, "VUE DE")).toBe(1001);

  // It went back to the earlier Runtime for a while, and staff renamed one there.
  await write(`UPDATE files SET name = 'Château.png' WHERE id = 'photo-7'`);
  const again = await openSite(undefined, { inObject: earlier.inObject });
  expect((await again.list({ search: "chateau" })).items).toMatchObject([{ id: "photo-7" }]);
  expect(await count(again, "eglise")).toBe(999);

  const restore = await again.backUp();
  await again.change("photo-7", "Gare.png", {});
  await restore();
  expect((await again.list({ search: "chateau" })).items).toMatchObject([{ id: "photo-7" }]);
  expect((await again.list({ search: "gare" })).items).toEqual([]);
});

it("counts and pages through what matches, in order and without what staff may not see", async () => {
  const site = await openSite();
  const visitor = site.browser({});
  const add = async (name: string, size: number) => {
    const id = await visitor.save(new File(["x".repeat(size)], name), document);
    await site.keep(id, {});
    return id;
  };
  const middle = await add("Été 2.txt", 20);
  const largest = await add("été 1.txt", 30);
  const smallest = await add("ETE 3.txt", 10);
  await add("Hiver.txt", 40);
  const hidden = await add("Été privé.txt", 50);
  await site.use(owner("first"), [hidden]);

  const asked = {
    search: "ete",
    orderBy: "largest",
    limit: 2,
    sight: { theirs: ["pages"], others: ["sightings"] },
  } as const;
  const first = await site.list({ ...asked, total: true });
  expect(first.items.map(({ id }) => id)).toEqual([largest, middle]);
  expect(first.total).toBe(3);
  const next = await site.list({ ...asked, cursor: first.nextCursor });
  expect(next.items.map(({ id }) => id)).toEqual([smallest]);
  expect(next.nextCursor).toBeNull();
});

it("keeps a live photo after the draft changes but lets staff remove it from history", async () => {
  const site = await openSite();
  const visitor = site.browser({});
  const owl = await visitor.save(png(), image);
  const page = { collection: "pages", id: "home/draft" };
  await site.use(page, [owl]);
  const online = { collection: "pages", id: "home/online" };
  await site.use(online, [owl]);
  await site.use({ collection: "pages", id: "home/version/1", isWeak: true }, [owl]);
  await site.keep(owl);
  await site.use(page, []);
  await expect(site.delete([owl])).rejects.toMatchObject({ code: "in_use" });
  const { medium } = await site.open(owl);
  expect(await (await visitor.open(medium.url)).arrayBuffer()).toEqual(await png().arrayBuffer());

  await site.use(online, []);
  site.setTime("2027-08-01T10:00:00Z");
  await site.cleanUp();
  expect(await visitor.describe(owl, "public")).toBeDefined();
  await site.delete([owl]);
  expect(await visitor.describe(owl, "public")).toBeUndefined();
  expect((await visitor.open(medium.url)).status).toBe(404);
});

it("leaves a whole selection intact when one photo belongs to a hidden collection", async () => {
  const site = await openSite();
  const visitor = site.browser({});
  const visible = await visitor.save(png(), image);
  const hidden = await visitor.save(png(), image);
  await site.keep(visible);
  await site.keep(hidden);
  await site.use(owner("first/draft"), [hidden]);
  await site.forget("sightings", ["first"]);

  const pagesOnly = { theirs: ["pages"], others: ["sightings"] };
  await expect(site.delete([visible, hidden], pagesOnly)).rejects.toMatchObject({
    code: "not_found",
  });
  expect((await site.open(visible)).medium.id).toBe(visible);
  expect((await site.open(hidden)).medium.id).toBe(hidden);
  await site.delete([visible], pagesOnly);
  expect(await visitor.describe(visible, "public")).toBeUndefined();
});

it("matches a retried draft to its original upload after a replacement", async () => {
  const site = await openSite();
  const editor = site.browser({ staff });
  const original = new File(["Open Monday"], "hours.txt");
  const replacement = new File(["Open Sunday"], "hours.txt");
  const id = await editor.save(original, document);
  await site.keep(id);
  const elsewhere = await editor.save(original, document);
  await site.replace(id, await editor.save(replacement, document));
  expect(await site.findSame(original, [id])).toEqual([id]);
  expect(await site.findSame(original, [elsewhere])).toEqual([elsewhere]);
  expect(await site.findSame(replacement, [id])).toEqual([]);
  const { medium } = await site.open(id);
  expect(new TextDecoder().decode(await (await editor.open(medium.url)).bytes())).toBe(
    "Open Sunday",
  );
});

const song = new File(["birds singing"], "owl.mp3", { type: "audio/mpeg" });
const start = {
  name: song.name,
  type: song.type,
  bytes: song.size,
  modified: song.lastModified,
  accepts: { image: false, types: null, maxMb: null },
};

it("never exposes an interrupted upload, even after cancellation", async () => {
  const site = await openSite();
  const { call, put } = site.staff(staff);
  const { id } = await call("files.start_upload", start);
  expect((await put(id, song)).status).toBe(200);
  site.unavailable.add("head");
  await expect(call("files.finish_upload", { id })).rejects.toThrow("R2 unavailable");
  site.unavailable.delete("head");
  expect(await site.browser({ staff }).describe(id, "private")).toBeUndefined();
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

it("renews a staff download for six days after completion, even if the upload started earlier", async () => {
  const site = await openSite();
  const { call, put } = site.staff(staff);
  const { id } = await call("files.start_upload", start);
  expect((await put(id, song)).status).toBe(200);
  site.setTime("2027-05-02T10:00:00Z");
  const first = await call("files.finish_upload", { id });
  await site.keep(id);
  const mira = site.browser({ staff });
  site.setTime("2027-05-08T09:59:59Z");
  expect((await mira.open(first.url)).status).toBe(403);
  const retry = await call("files.finish_upload", { id });
  expect(retry.id).toBe(id);
  expect(await (await mira.open(retry.url)).arrayBuffer()).toEqual(await song.arrayBuffer());
  site.setTime("2027-05-08T10:00:00Z");
  await expect(call("files.finish_upload", { id })).rejects.toMatchObject({ code: "not_found" });
});

it("never issues the replacement recording on a retry of the original upload", async () => {
  const site = await openSite();
  const { call, put } = site.staff(staff);
  const { id } = await call("files.start_upload", start);
  expect((await put(id, song)).status).toBe(200);
  await call("files.finish_upload", { id });
  await site.keep(id);
  const editor = site.browser({ staff });
  const next = new File(["new recording"], song.name, { type: song.type });
  await site.replace(id, await editor.save(next, document));
  await expect(call("files.finish_upload", { id })).rejects.toMatchObject({ code: "not_found" });
  const { medium } = await site.open(id);
  expect(await (await editor.open(medium.url)).arrayBuffer()).toEqual(await next.arrayBuffer());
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
  expect(await env.FILES.head(`files/${id}`)).toBeNull();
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

it("refuses a file that the field can't take before any part is sent", async () => {
  const site = await openSite();
  const { call } = site.staff(staff);
  const mb = 1024 * 1024;
  const photo = { ...start, name: "owl.jpg", type: "image/jpeg" };
  const anyImage = { ...start.accepts, image: true };
  await expect(
    call("files.start_upload", { ...photo, bytes: 20 * mb + 1, accepts: anyImage }),
  ).rejects.toThrow("20 MB");
  expect(
    await call("files.start_upload", { ...photo, bytes: 20 * mb, accepts: anyImage }),
  ).toMatchObject({ arrived: [] });
  const smallPdf = { image: false, types: ["application/pdf"], maxMb: 5 };
  const pdf = { ...start, name: "walk.pdf", type: "application/pdf", accepts: smallPdf };
  await expect(call("files.start_upload", { ...pdf, bytes: 5 * mb + 1 })).rejects.toThrow("5 MB");
  await expect(call("files.start_upload", { ...start, accepts: smallPdf })).rejects.toMatchObject({
    code: "invalid",
  });
});

it("rejects a negative byte count for a multipart upload", async () => {
  const site = await openSite();
  await expect(
    site.staff(staff).call("files.start_upload", { ...start, bytes: -1 }),
  ).rejects.toMatchObject({ code: "invalid" });
});

it("keeps both versions charged through recovery and a failed bucket deletion", async () => {
  const retained = new Map<string, number>();
  const site = await openSite({
    async reserve(id, bytes) {
      if (retained.size >= 2) return "full";
      retained.set(id, bytes);
      return "reserved";
    },
    async retain(id, bytes) {
      retained.set(id, bytes);
    },
    async release(ids) {
      for (const id of ids) retained.delete(id);
    },
  });
  const editor = site.browser({ staff });
  const first = await editor.save(new File(["dawn"], "hours.txt"), document);
  await site.keep(first);
  const second = await editor.save(new File(["sunset"], "hours.txt"), document);
  await site.replace(first, second);
  await site.bringBack(first, first);
  await site.delete([first]);
  site.setTime("2027-05-09T09:59:59Z");
  await site.cleanUp();
  await expect(editor.save(song, document)).rejects.toMatchObject({ code: "condition" });
  site.setTime("2027-05-09T10:00:00Z");
  site.unavailable.add("delete");
  await expect(site.cleanUp()).rejects.toThrow("R2 unavailable");
  expect([...retained]).toEqual([
    [first, 4],
    [second, 6],
  ]);
  site.unavailable.delete("delete");
  await site.cleanUp();
  expect(retained.size).toBe(0);
  expect(await editor.save(song, document)).toBeTruthy();
});

it.each(["cleanup", "retry"])(
  "keeps partial uploads charged until %s confirms an interrupted abort",
  async (recovery) => {
    const pending = new Set<string>();
    const site = await openSite({
      async reserve(id) {
        if (pending.size) return "full";
        pending.add(id);
        return "reserved";
      },
      async retain() {},
      async release(ids) {
        for (const id of ids) pending.delete(id);
      },
    });
    const { call, put } = site.staff(staff);
    const { id } = await call("files.start_upload", start);
    await put(id, song);
    site.unavailable.add("head");
    await expect(call("files.cancel_upload", { id })).rejects.toThrow("R2 unavailable");
    await expect(call("files.finish_upload", { id })).rejects.toMatchObject({ code: "not_found" });
    await expect(call("files.start_upload", start)).rejects.toMatchObject({ code: "condition" });
    site.unavailable.delete("head");
    await site.staff({ ...staff, id: "jon" }).call("files.cancel_upload", { id });
    expect(pending.has(id)).toBe(true);
    if (recovery === "retry") await call("files.cancel_upload", { id });
    else await site.cleanUp();
    const fresh = await call("files.start_upload", start);
    expect(fresh.id).not.toBe(id);
  },
);

it("releases the camera details removed from a multipart photo", async () => {
  const photo = await phonePhoto("nest at 51.4778, -0.0014");
  let reserved = 0;
  let retained = 0;
  const site = await openSite({
    async reserve(_, bytes) {
      reserved += bytes;
      return "reserved";
    },
    async retain(_, bytes) {
      reserved = 0;
      retained = bytes;
    },
    async release() {},
  });
  const { call, put } = site.staff(staff);
  const { id } = await call("files.start_upload", {
    ...start,
    name: photo.name,
    type: photo.type,
    bytes: photo.size,
    accepts: { ...start.accepts, image: true },
  });
  expect(reserved).toBe(photo.size);
  await put(id, photo);
  const file = await call("files.finish_upload", { id });
  expect(reserved).toBe(0);
  expect(retained).toBeLessThan(photo.size);
  expect(retained).toBe((await env.FILES.head("files/" + id))?.size);
  expect(file.bytes).toBe(retained);
});
