import assert from "node:assert/strict";
import { test } from "node:test";

import { inspectImage, untilt, withoutMetadata } from "@repo/static-image";
import sharp, { type Sharp } from "sharp";

/** A red corner at the top left and a blue one at the top right show how a picture is turned. */
async function marked(format: "jpeg" | "webp", orientation: number) {
  const corner = (background: string) =>
    sharp({ create: { width: 16, height: 16, channels: 3, background } })
      .png()
      .toBuffer();
  const image = sharp({ create: { width: 64, height: 32, channels: 3, background: "white" } })
    .composite([
      { input: await corner("red"), left: 0, top: 0 },
      { input: await corner("blue"), left: 48, top: 0 },
    ])
    .withMetadata({ orientation });
  return format === "jpeg"
    ? image.jpeg({ quality: 100 }).toBuffer()
    : image.webp({ lossless: true }).toBuffer();
}

/** Names the color of each corner, clockwise from the top left. */
async function corners(image: Sharp) {
  const { data, info } = await image.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => {
    const [red = 0, green = 0, blue = 0] = data.subarray((y * info.width + x) * info.channels);
    return green > 128 ? "white" : red > blue ? "red" : "blue";
  };
  const [right, bottom] = [info.width - 5, info.height - 5];
  return [at(4, 4), at(right, 4), at(right, bottom), at(4, bottom)];
}

for (const format of ["jpeg", "webp"] as const)
  for (let orientation = 1; orientation <= 8; orientation++)
    await test(`a ${format} with orientation ${orientation} says how to turn it upright, once`, async () => {
      const original = await marked(format, orientation);
      const { bytes, turn } = untilt(original);
      // The flip comes before the rotation, as in Cloudflare Images.
      let picture = sharp(bytes);
      if (turn.flip === "h") picture = picture.flop();
      if (turn.flip === "v") picture = picture.flip();
      const turned = sharp(await picture.png().toBuffer()).rotate(turn.rotate ?? 0);
      assert.deepEqual(await corners(turned), await corners(sharp(original).autoOrient()));
      assert.deepEqual(untilt(bytes).turn, {});
    });

await test("a copy loses its camera details and stays the same picture", async () => {
  const source = await marked("jpeg", 1);
  const copy = await sharp(source)
    .withExif({ IFD0: { Copyright: "Ada" }, IFD3: { GPSLatitudeRef: "N" } })
    .withXmp("<x:xmpmeta xmlns:x='adobe:ns:meta/'>Harbour</x:xmpmeta>")
    .webp({ lossless: true })
    .toBuffer();
  const before = await sharp(copy).metadata();
  assert.ok(before.exif && before.xmp);
  const clean = withoutMetadata(copy);
  const after = await sharp(clean).metadata();
  assert.equal(after.exif, undefined);
  assert.equal(after.xmp, undefined);
  assert.deepEqual(await corners(sharp(clean)), await corners(sharp(copy)));
  const { width, height } = inspectImage(new Uint8Array(clean).buffer, false);
  assert.deepEqual([width, height], [64, 32]);
});

await test("a photo with broken or missing camera details is sent as it is", async () => {
  const plain = await sharp({ create: { width: 4, height: 4, channels: 3, background: "red" } })
    .png()
    .toBuffer();
  const broken = (await marked("jpeg", 6)).subarray(0, 24);
  for (const bytes of [plain, broken])
    assert.deepEqual(untilt(bytes), { bytes: new Uint8Array(bytes), turn: {} });
});

await test("a photo with two orientations has the size of its copy, whichever a reader believes", async () => {
  const photo = await marked("jpeg", 6);
  const tiff = photo.indexOf("Exif\0\0") + 6;
  const little = photo.readUInt16BE(tiff) === 0x4949;
  const read = (offset: number) =>
    little ? photo.readUInt16LE(offset) : photo.readUInt16BE(offset);
  const write = (value: number, offset: number) =>
    little ? photo.writeUInt16LE(value, offset) : photo.writeUInt16BE(value, offset);
  const directory = tiff + 8;
  const entries = Array.from({ length: read(directory) }, (_, entry) => directory + 2 + entry * 12);
  const first = entries.find((entry) => read(entry) === 0x0112);
  const other = entries.find((entry) => entry !== first);
  assert.ok(first && other);
  photo.copy(photo, other, first, first + 12);
  write(1, Math.min(first, other) + 8);

  const { bytes, turn } = untilt(photo);
  assert.deepEqual(turn, {});
  assert.deepEqual(new Set([read(first + 8), read(other + 8)]), new Set([1, 6]));
  const { width, height } = inspectImage(new Uint8Array(photo).buffer, true);
  assert.deepEqual([width, height], [64, 32]);
  assert.equal((await sharp(bytes).metadata()).orientation, 1);
});
