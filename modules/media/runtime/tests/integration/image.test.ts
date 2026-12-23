import { env } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";

import { InvalidMedia, makeMedia } from "../../src/index.ts";

const media = makeMedia(env.DB, env.MEDIA);
beforeEach(() => media.initialize());

function image(base64: string) {
  return new File([Uint8Array.fromBase64(base64)], "walk.png", { type: "image/png" });
}

const portrait = image(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACAQAAAACx+ouKAAAADElEQVQI12NoYGgAAAIEAQEcETK/AAAAAElFTkSuQmCC",
);
const rotated = image(
  "/9j/4QAiRXhpZgAASUkqAAgAAAABABIBAwABAAAABgAAAAAAAAD/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAIBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
);
const panorama = image("UklGRiAAAABXRUJQVlA4TBQAAAAvAIUAAAcQEf0PAAnh/3stov9pGA==");
const small = image("UklGRhoAAABXRUJQVlA4TA4AAAAvfwIAAAcQEf0PRET/Aw==");
const large = image("UklGRiAAAABXRUJQVlA4TBQAAAAv/4QAAAcQEf0PAAnh/3stov+pFw==");

const details = { folder: "coast", alt: "The ferry landing" };

it("uses the encoded JPEG orientation and type even when the uploader claims PNG", async () => {
  const uploaded = await media.upload({ ...details, original: rotated, small: portrait });
  expect(uploaded).toMatchObject({
    type: "image/jpeg",
    width: 1,
    height: 2,
    variants: [{ size: "small", type: "image/png", width: 1, height: 2 }],
  });
});

it("requires both sizes rounded to match the panorama's proportions", async () => {
  const input = { ...details, original: panorama, small, large };
  const uploaded = await media.upload(input);
  expect(uploaded.variants).toEqual([
    { size: "small", type: "image/webp", width: 640, height: 1 },
    { size: "large", type: "image/webp", width: 1280, height: 3 },
  ]);
  const stretched = image("UklGRiAAAABXRUJQVlA4TBQAAAAv/0QAAAcQEf0PAAnh/3oxov+pDw==");
  await expect(media.upload({ ...input, large: stretched })).rejects.toBeInstanceOf(InvalidMedia);
  await expect(media.upload({ ...details, original: panorama, small })).rejects.toBeInstanceOf(
    InvalidMedia,
  );
});

it("rejects oversized declared dimensions even in a tiny file", async () => {
  const bytes = await portrait.arrayBuffer();
  new DataView(bytes).setUint32(20, 24_000_001);
  const file = new File([bytes], "huge.png");
  await expect(media.upload({ ...details, original: file, small: file })).rejects.toBeInstanceOf(
    InvalidMedia,
  );
});

it.each([
  ["EXIF metadata", rotated],
  [
    "a WebP canvas hiding a differently sized frame",
    image("UklGRiwAAABXRUJQVlA4WAoAAAAAAAAAAAAAAQAAVlA4TA4AAAAvAQAAAAcQEf0PRET/Aw=="),
  ],
  [
    "animated WebP",
    image(
      "UklGRoQAAABXRUJQVlA4WAoAAAACAAAAAAAAAQAAQU5JTQYAAAD/////AABBTk1GKgAAAAAAAAAAAAAAAAEAAJABAAJWUDhMEQAAAC8AQAAAB9D//ve//4GI6H8AAEFOTUYmAAAAAAAAAAAAAAAAAQAAkAEAAFZQOEwOAAAALwBAAAAHEBH9D0RE/wM=",
    ),
  ],
  [
    "animated PNG",
    image(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAIAAAAW4yFwAAAACXBIWXMAAAABAAAAAQBPJcTWAAAACGFjVEz/////AAAAAWSX0BAAAAAaZmNUTAAAAAAAAAABAAAAAgAAAAAAAAAAAAEAAQAAR1e1SAAAABBJREFUeJxjZGBgYPnPwAAAAx0BBUQ3wYwAAAAaZmNUTAAAAAEAAAABAAAAAQAAAAAAAAABAAEAAQAAay4+UQAAABBmZEFUAAAAAnicY/z/nwEABQMCAGLqLQwAAAAASUVORK5CYII=",
    ),
  ],
  ["SVG", new File(['<svg width="1" height="2"/>'], "walk.png", { type: "image/png" })],
  ["a truncated PNG", new File([portrait.slice(0, 33)], "walk.png", { type: "image/png" })],
])("refuses a public variant with %s", async (_, file) => {
  await expect(
    media.upload({ ...details, original: portrait, small: file }),
  ).rejects.toBeInstanceOf(InvalidMedia);
});
