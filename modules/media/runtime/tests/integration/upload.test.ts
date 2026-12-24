import { env } from "cloudflare:workers";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { open } from "../site.ts";

let media: Awaited<ReturnType<typeof open>>;
beforeEach(async () => {
  media = await open();
});
afterEach(() => vi.restoreAllMocks());

function image(base64: string) {
  return new File([Uint8Array.fromBase64(base64)], "walk.png", { type: "image/png" });
}

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACAQAAAACx+ouKAAAADElEQVQI12NoYGgAAAIEAQEcETK/AAAAAElFTkSuQmCC";
const portrait = image(png);
const rotated = image(
  "/9j/4QAiRXhpZgAASUkqAAgAAAABABIBAwABAAAABgAAAAAAAAD/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAIBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
);

async function scaled(width: number, height: number) {
  const larger = await env.IMAGES.input(portrait.stream())
    .transform({ width, height, fit: "cover" })
    .output({ format: "image/png" });
  return new File([await larger.response().arrayBuffer()], "walk.png", { type: "image/png" });
}

const sizeIn = async (response: Response) => {
  const info = await env.IMAGES.info(new Blob([await response.arrayBuffer()]).stream());
  return "width" in info ? [info.format, info.width, info.height] : info;
};

it("makes WebP copies of a wide photo and keeps the original as it came", async () => {
  const original = await scaled(1600, 1000);
  const uploaded = await media.upload(original);
  expect(uploaded).toMatchObject({
    type: "image/png",
    width: 1600,
    height: 1000,
    bytes: original.size,
    variants: [
      { size: "small", type: "image/webp", width: 640, height: 400 },
      { size: "large", type: "image/webp", width: 1280, height: 800 },
    ],
  });
  expect(await sizeIn(await media.file(uploaded.id, "small"))).toEqual(["image/webp", 640, 400]);
  expect(await sizeIn(await media.file(uploaded.id, "large"))).toEqual(["image/webp", 1280, 800]);
  expect(await (await media.file(uploaded.id, "original")).bytes()).toEqual(await original.bytes());
});

it("turns a phone photo upright and removes its camera details from the copy", async () => {
  const jpeg = await rotated.bytes();
  // Ultra HDR photos and iPhones add an index of further pictures, and Samsung a trailer.
  const index = Uint8Array.of(0xff, 0xe2, 0, 8, 0x4d, 0x50, 0x46, 0, 0, 0);
  const photo = new File([jpeg.slice(0, 2), index, jpeg.slice(2), "SEFH and more"], "IMG_1.jpg");
  const uploaded = await media.upload(photo);
  expect(uploaded).toMatchObject({
    type: "image/jpeg",
    width: 1,
    height: 2,
    variants: [{ width: 1, height: 2 }],
  });
  const copy = await (await media.file(uploaded.id, "small")).bytes();
  expect(new TextDecoder("latin1").decode(copy)).not.toContain("EXIF");
});

const claimed = (part: string | Blob | Uint8Array<ArrayBuffer>, name: string) =>
  new File([part], name, { type: "image/png" });
const large = (type: string, ...start: number[]) => {
  const bytes = new Uint8Array(8 * 1024 * 1024 + 1);
  bytes.set(start);
  return new File([bytes], "IMG_1.jpg", { type });
};
const huge = (() => {
  const bytes = Uint8Array.fromBase64(png);
  const header = new DataView(bytes.buffer);
  header.setUint32(16, 6000);
  header.setUint32(20, 4001);
  return new File([bytes], "huge.png", { type: "image/png" });
})();

it.each([
  ["pixels", "more than 24 million pixels", huge],
  ["size", "more than 8 MiB", large("image/png")],
  ["size", "more than 8 MiB that came without its type", large("", 0xff, 0xd8, 0xff, 0xe1)],
  ["type", "an SVG", claimed('<svg width="1" height="2"/>', "walk.png")],
  ["unreadable", "a truncated PNG", claimed(portrait.slice(0, 33), "walk.png")],
])("refuses for %s an image with %s and stores nothing", async (reason, _, file) => {
  expect(await media.add(file)).toEqual({ status: "refused", reason });
  expect((await media.library()).items).toEqual([]);
  expect((await env.FILES.list()).objects).toEqual([]);
});

it("stores nothing when the allowance runs out before the second copy", async () => {
  let made = 0;
  const site = await open({
    ...env.IMAGES,
    info: env.IMAGES.info.bind(env.IMAGES),
    input: (stream) => {
      if (made++) throw Object.assign(new Error("Cloudflare Images failed."), { code: 9422 });
      return env.IMAGES.input(stream);
    },
  });
  expect(await site.add(await scaled(1600, 1000))).toEqual({ status: "refused", reason: "quota" });
  expect((await site.library()).items).toEqual([]);
  expect((await env.FILES.list()).objects).toEqual([]);
});

const mebibyte = 1024 * 1024;

it("goes on with a large file after a lost part, and lets a player seek in it", async () => {
  const bytes = new Uint8Array(17 * mebibyte);
  for (const [index] of bytes.entries()) bytes[index] = (index * 31 + (index >> 16)) % 251;
  const film = new File([bytes], "Tide at dawn.mp4", { type: "video/mp4" });
  const { name, type, size } = film;
  const started = await media.staff("start", {
    name,
    type,
    bytes: size,
    folder: "",
    alt: "",
    private: false,
  });
  assert(started.status === "started");
  const { id } = started;
  const part = (number: number) => film.slice((number - 1) * 8 * mebibyte, number * 8 * mebibyte);
  const first = await media.sendPart(id, 1, part(1));
  // The connection drops halfway through, and Studio sends the part again.
  await expect(media.sendPart(id, 2, part(2).slice(0, 1000))).rejects.toThrow("Part 2 needs");
  await media.sendPart(id, 2, part(2));
  const parts = [first, await media.sendPart(id, 2, part(2)), await media.sendPart(id, 3, part(3))];
  const saved = await media.staff("finish", { id, parts });
  assert(saved.status === "saved");
  expect(await media.staff("finish", { id, parts })).toEqual(saved);
  expect(saved.file).toMatchObject({ name: "Tide at dawn.mp4", type: "video/mp4", bytes: size });

  await media.pin(id);
  const play = (range: string, headers: Record<string, string> = {}) =>
    media.read(`public/${id}/original`, { Range: range, ...headers });
  const start = 8 * mebibyte - 2;
  const seek = await play(`bytes=${start}-${start + 3}`);
  expect(seek.status).toBe(206);
  expect(seek.headers.get("Content-Range")).toBe("bytes 8388606-8388609/17825792");
  expect(await seek.bytes()).toEqual(bytes.slice(start, start + 4));
  const known = { "If-Range": seek.headers.get("ETag") ?? "" };
  expect((await play("bytes=2-4", known)).status).toBe(206);
  // The browser holds the start of a file that staff have replaced.
  const replaced = await play("bytes=2-4", { "If-Range": '"another"' });
  expect([replaced.status, replaced.headers.get("Content-Length")]).toEqual([200, "17825792"]);
  await replaced.body?.cancel();
  const end = await play("bytes=-3");
  expect(await end.bytes()).toEqual(bytes.slice(-3));
  expect((await play("bytes=17825792-")).status).toBe(416);
  const whole = await play("bytes=0-");
  expect(whole.headers.get("Content-Length")).toBe("17825792");
  await whole.body?.cancel();
});

it("finishes an upload on the next try if the reply of the bucket was lost", async () => {
  const resume = env.FILES.resumeMultipartUpload.bind(env.FILES);
  vi.spyOn(env.FILES, "resumeMultipartUpload").mockImplementation((key, id) => {
    const upload = resume(key, id);
    const complete = async (parts: R2UploadedPart[]) => {
      await upload.complete(parts);
      throw new Error("Lost reply");
    };
    return {
      key,
      uploadId: id,
      uploadPart: upload.uploadPart.bind(upload),
      abort: upload.abort.bind(upload),
      complete,
    };
  });
  const menu = new File(["%PDF-1.7"], "menu.pdf", { type: "application/pdf" });
  expect(await media.upload(menu)).toMatchObject({ name: "menu.pdf", bytes: 8 });
});
