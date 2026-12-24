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

const portrait = image(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACAQAAAACx+ouKAAAADElEQVQI12NoYGgAAAIEAQEcETK/AAAAAElFTkSuQmCC",
);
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

it("never enlarges an image, and leaves out a size it would not need", async () => {
  const uploaded = await media.upload(await scaled(300, 200));
  expect(uploaded.variants).toEqual([
    { size: "small", type: "image/webp", width: 300, height: 200 },
  ]);
});

it("turns a phone photo upright and removes its camera details from the copy", async () => {
  const uploaded = await media.upload(rotated);
  expect(uploaded).toMatchObject({
    type: "image/jpeg",
    width: 1,
    height: 2,
    variants: [{ width: 1, height: 2 }],
  });
  const copy = await (await media.file(uploaded.id, "small")).bytes();
  expect(new TextDecoder("latin1").decode(copy)).not.toContain("EXIF");
});

it("accepts what phones add to a photo", async () => {
  const jpeg = await rotated.bytes();
  // An index of further pictures, which Ultra HDR photos and iPhones have.
  const index = Uint8Array.of(0xff, 0xe2, 0, 8, 0x4d, 0x50, 0x46, 0, 0, 0);
  const pictures = new File([jpeg.slice(0, 2), index, jpeg.slice(2)], "hdr.jpg");
  const trailing = new File([jpeg, "SEFH and more"], "samsung.jpg");
  for (const file of [pictures, trailing]) {
    const uploaded = await media.upload(file);
    expect(uploaded).toMatchObject({ width: 1, height: 2, bytes: file.size });
  }
});

function claiming(width: number, height: number) {
  const bytes = Uint8Array.fromBase64(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACAQAAAACx+ouKAAAADElEQVQI12NoYGgAAAIEAQEcETK/AAAAAElFTkSuQmCC",
  );
  const header = new DataView(bytes.buffer);
  header.setUint32(16, width);
  header.setUint32(20, height);
  return new File([bytes], "huge.png");
}

it.each([
  ["pixels", "more than 24 million pixels", claiming(6000, 4001)],
  ["pixels", "a side longer than Cloudflare accepts", claiming(12_001, 2)],
  ["size", "more than 8 MiB", new File([new Uint8Array(8 * 1024 * 1024 + 1)], "large.png")],
  ["heic", "a HEIC photo", new File(["\0\0\0\x18ftypheic\0\0\0\0"], "IMG_0001.HEIC")],
  ["type", "an SVG", new File(['<svg width="1" height="2"/>'], "walk.png")],
  [
    "type",
    "an animated WebP",
    image(
      "UklGRoQAAABXRUJQVlA4WAoAAAACAAAAAAAAAQAAQU5JTQYAAAD/////AABBTk1GKgAAAAAAAAAAAAAAAAEAAJABAAJWUDhMEQAAAC8AQAAAB9D//ve//4GI6H8AAEFOTUYmAAAAAAAAAAAAAAAAAQAAkAEAAFZQOEwOAAAALwBAAAAHEBH9D0RE/wM=",
    ),
  ],
  [
    "type",
    "an animated PNG",
    image(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAIAAAAW4yFwAAAACXBIWXMAAAABAAAAAQBPJcTWAAAACGFjVEz/////AAAAAWSX0BAAAAAaZmNUTAAAAAAAAAABAAAAAgAAAAAAAAAAAAEAAQAAR1e1SAAAABBJREFUeJxjZGBgYPnPwAAAAx0BBUQ3wYwAAAAaZmNUTAAAAAEAAAABAAAAAQAAAAAAAAAAAAEAAQAAay4+UQAAABBmZEFUAAAAAnicY/z/nwEABQMCAGLqLQwAAAAASUVORK5CYII=",
    ),
  ],
  ["unreadable", "a truncated PNG", new File([portrait.slice(0, 33)], "walk.png")],
])("refuses for %s an image with %s and stores nothing", async (reason, _, file) => {
  expect(await media.add(file)).toEqual({ status: "refused", reason });
  expect((await media.library()).items).toEqual([]);
  expect((await env.FILES.list()).objects).toEqual([]);
});

/** Makes the first copy, then fails like Cloudflare would. */
function failing(code: number, message = "Cloudflare Images failed."): ImagesBinding {
  let made = 0;
  return {
    ...env.IMAGES,
    info: env.IMAGES.info.bind(env.IMAGES),
    input: (stream) => {
      if (made++) throw Object.assign(new Error(message), { code });
      return env.IMAGES.input(stream);
    },
  };
}

it("stores nothing when the allowance runs out before the second copy", async () => {
  const site = await open(failing(9422));
  expect(await site.add(await scaled(1600, 1000))).toEqual({ status: "refused", reason: "quota" });
  expect((await site.library()).items).toEqual([]);
  expect((await env.FILES.list()).objects).toEqual([]);
});

it.each([
  [9523, "Cloudflare Images failed."],
  // What Cloudflare answers for a PNG with broken image data.
  [
    9516,
    "IMAGES_TRANSFORM_ERROR 9516: Could not resize the image: error during decoding: Error while decoding the PNG image. The file may be incomplete or damaged",
  ],
])("refuses an image that Cloudflare cannot read, with code %i", async (code, message) => {
  const site = await open(failing(code, message));
  const refused = { status: "refused", reason: "unreadable" };
  expect(await site.add(await scaled(1600, 1000))).toEqual(refused);
  expect((await env.FILES.list()).objects).toEqual([]);
});

it.each([9516, 9529])(
  "fails, instead of blaming the image, after a passing fault %i",
  async (code) => {
    const site = await open(failing(code));
    await expect(site.add(await scaled(1600, 1000))).rejects.toThrow("Cloudflare Images failed.");
    expect((await site.library()).items).toEqual([]);
    expect((await env.FILES.list()).objects).toEqual([]);
  },
);

it("gives a file a name that a download can have, ending in what the file is", async () => {
  const names = [];
  for (const name of ["../Harbour.PNG", "tide\ttable.png", "..", "invoice.zip", "page.html"])
    names.push((await media.upload(new File([await portrait.bytes()], name))).name);
  names.push((await media.upload(new File([await rotated.bytes()], "jetty.jpeg"))).name);
  expect(names).toEqual([
    ".. Harbour.PNG",
    "tide table.png",
    "image.png",
    "invoice.zip.png",
    "page.html.png",
    "jetty.jpeg",
  ]);
});

it("names the parts that are wrong before writing a library entry", async () => {
  const duplicate = new FormData();
  for (const [name, part] of Object.entries({ original: portrait, folder: "", alt: "" }))
    duplicate.set(name, part);
  duplicate.append("folder", "Other");
  await expect(media.send(duplicate)).rejects.toThrow("Send folder only once.");
  const misnamed = new FormData();
  misnamed.set("file", portrait);
  misnamed.set("folder", "");
  await expect(media.send(misnamed)).rejects.toThrow(
    [
      "file: Unknown property. Accepted: original, folder, alt.",
      "original: Missing key",
      "alt: Missing key",
    ].join("\n"),
  );
  const cut = { "Content-Type": "multipart/form-data; boundary=upload" };
  expect((await media.send("--upload\r\n", cut)).status).toBe(400);
  expect((await media.send("{}", { "Content-Type": "application/json" })).status).toBe(415);
  expect((await media.library()).items).toEqual([]);
});

it("limits the whole upload even if its size is not declared", async () => {
  let remaining = 25;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (remaining-- > 0) controller.enqueue(new Uint8Array(1024 * 1024));
      else controller.close();
    },
  });
  const result = await media.send(body, {
    "Content-Type": "multipart/form-data; boundary=upload",
  });
  expect(result.status).toBe(413);
});
