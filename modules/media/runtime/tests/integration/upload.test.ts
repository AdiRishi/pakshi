import { env } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";

import { open } from "../site.ts";

let media: Awaited<ReturnType<typeof open>>;
beforeEach(async () => {
  media = await open();
});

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
  return new File([await larger.response().arrayBuffer()], "walk.png");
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

const huge = (() => {
  const bytes = Uint8Array.fromBase64(png);
  const header = new DataView(bytes.buffer);
  header.setUint32(16, 6000);
  header.setUint32(20, 4001);
  return new File([bytes], "huge.png");
})();

it.each([
  ["pixels", "more than 24 million pixels", huge],
  ["size", "more than 8 MiB", new File([new Uint8Array(8 * 1024 * 1024 + 1)], "large.png")],
  ["type", "an SVG", new File(['<svg width="1" height="2"/>'], "walk.png")],
  ["unreadable", "a truncated PNG", new File([portrait.slice(0, 33)], "walk.png")],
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
