import type { MediaUpload } from "@repo/media-contract/site";
import { readExifOrientation } from "image-size/types/exif";
import { JPG } from "image-size/types/jpg";
import { PNG } from "image-size/types/png";
import { View } from "image-size/types/view";
import { WEBP } from "image-size/types/webp";

export class InvalidMedia extends Error {}

function reject(): never {
  throw new InvalidMedia("Expected a static JPEG, PNG or WebP image.");
}

function jpeg(view: View, original: boolean) {
  const bytes = view.bytes();
  let frame = false;
  let scan = false;
  let offset = 2;
  while (offset < view.byteLength) {
    if (view.u8(offset) !== 0xff) reject();
    while (view.u8(offset) === 0xff) offset++;
    const marker = view.u8(offset++);
    if (marker === 0xd9) {
      if (!scan || offset !== view.byteLength) reject();
      return { type: "image/jpeg", ...JPG.calculate(view) };
    }
    const length = view.u16be(offset);
    if (length < 2 || offset + length >= view.byteLength) reject();
    if (marker === 0xe1 && !original) reject();
    if (marker === 0xe2 && view.is(offset + 2, "MPF\0")) reject();
    if (marker >= 0xc0 && marker <= 0xc2) {
      if (frame || length < 11) reject();
      frame = true;
    }
    offset += length;
    if (marker !== 0xda) continue;
    if (!frame || length < 8) reject();
    scan = true;
    // Progressive JPEGs can carry metadata between scans. Skip escaped
    // data bytes and restart markers until the next segment.
    for (;;) {
      offset = bytes.indexOf(0xff, offset);
      if (offset < 0) reject();
      const next = view.u8(offset + 1);
      if (next !== 0 && (next < 0xd0 || next > 0xd7)) break;
      offset += 2;
    }
  }
  return reject();
}

function png(view: View, original: boolean) {
  if (view.u8(0) !== 0x89 || view.u32be(8) !== 13 || !view.is(12, "IHDR")) reject();
  let data = false;
  let offset = 8;
  while (offset < view.byteLength) {
    const length = view.u32be(offset);
    const chunk = offset + 4;
    offset += length + 12;
    if (offset > view.byteLength || (chunk !== 12 && view.is(chunk, "IHDR"))) reject();
    if (view.is(chunk, "acTL") || view.is(chunk, "fcTL") || view.is(chunk, "fdAT")) reject();
    if (!original && view.is(chunk, "eXIf")) reject();
    if (view.is(chunk, "IDAT") && length) data = true;
    if (view.is(chunk, "IEND")) {
      if (!data || length || offset !== view.byteLength) reject();
      return { type: "image/png", ...PNG.calculate(view) };
    }
  }
  return reject();
}

function webp(view: View, original: boolean) {
  if (view.u32le(4) !== view.byteLength - 8) reject();
  const canvas = WEBP.calculate(view);
  let frame = false;
  let offset = 12;
  while (offset < view.byteLength) {
    const length = view.u32le(offset + 4);
    const start = offset + 8;
    const end = start + length + (length % 2);
    if (end > view.byteLength || view.is(offset, "ANIM") || view.is(offset, "ANMF")) reject();
    if (view.is(offset, "VP8X")) {
      if (offset !== 12 || length !== 10 || view.u8(start) & 2) reject();
    } else if (view.is(offset, "EXIF")) {
      if (!original) reject();
      const exif = new View(view.buffer, view.byteOffset + start, length);
      canvas.orientation = readExifOrientation(exif, exif.is(0, "Exif\0\0") ? 6 : 0) ?? 1;
    } else if (view.is(offset, "VP8 ") || view.is(offset, "VP8L")) {
      if (frame) reject();
      if (view.is(offset, "VP8L")) {
        if (length <= 5 || view.u8(start) !== 0x2f) reject();
      } else if (length <= 10 || !view.is(start + 3, "\x9d\x01\x2a")) reject();
      // A static VP8X canvas must agree with its embedded frame. The parser
      // expects the frame's chunk header twelve bytes into its input.
      if (offset !== 12) {
        const image = WEBP.calculate(
          new View(view.buffer, view.byteOffset + offset - 12, length + 20),
        );
        if (image.width !== canvas.width || image.height !== canvas.height) reject();
      }
      frame = true;
    }
    offset = end;
  }
  if (!frame) reject();
  return { type: "image/webp", ...canvas };
}

function parse(view: View, original: boolean) {
  try {
    if (JPG.validate(view)) return jpeg(view, original);
    if (PNG.validate(view)) return png(view, original);
    if (WEBP.validate(view)) return webp(view, original);
  } catch (error) {
    if (!(error instanceof RangeError || error instanceof TypeError)) throw error;
  }
  return reject();
}

async function inspect(file: File, original: boolean) {
  const {
    type,
    width,
    height,
    orientation = 1,
  } = parse(new View(await file.arrayBuffer()), original);
  if (!width || !height || width * height > 24_000_000 || orientation < 1 || orientation > 8)
    reject();
  return orientation >= 5 ? { type, width: height, height: width } : { type, width, height };
}

export async function validateImages(input: MediaUpload) {
  const original = await inspect(input.original, true);
  const needsLarge = original.width > 640;
  if (Boolean(input.large) !== needsLarge) {
    throw new InvalidMedia("Unexpected set of image sizes.");
  }
  async function variant(file: File, limit: number) {
    const image = await inspect(file, false);
    const width = Math.min(limit, original.width);
    const height = Math.max(1, Math.round((width * original.height) / original.width));
    if (image.width !== width || image.height !== height) {
      throw new InvalidMedia("The resized image has incorrect dimensions.");
    }
    return image;
  }
  const small = await variant(input.small, 640);
  return input.large
    ? { original, small, large: await variant(input.large, 1280) }
    : { original, small };
}
