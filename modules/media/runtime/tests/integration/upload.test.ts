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
  await expect(media.upload({ ...input, large: stretched })).rejects.toThrow(
    /incorrect dimensions/u,
  );
  await expect(media.upload({ ...details, original: panorama, small })).rejects.toThrow(
    /image sizes/u,
  );
});

it("rejects oversized declared dimensions even in a tiny file", async () => {
  const bytes = await portrait.arrayBuffer();
  new DataView(bytes).setUint32(20, 24_000_001);
  const file = new File([bytes], "huge.png");
  await expect(media.upload({ ...details, original: file, small: file })).rejects.toThrow(
    /static JPEG/u,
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
  await expect(media.upload({ ...details, original: portrait, small: file })).rejects.toThrow(
    /static JPEG/u,
  );
});

it("rejects malformed and duplicate parts before writing a library entry", async () => {
  const duplicate = new FormData();
  for (const [name, part] of Object.entries({ ...details, original: portrait, small: portrait }))
    duplicate.set(name, part);
  duplicate.append("folder", "Other");
  const malformed = new FormData();
  malformed.set("original", "missing.png");
  for (const body of [duplicate, malformed]) expect((await media.send(body)).status).toBe(400);
  expect((await media.send("{}", { "Content-Type": "application/json" })).status).toBe(415);
  expect((await media.library()).items).toEqual([]);
});

it("limits the whole upload even if its size is not declared", async () => {
  let remaining = 14;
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
