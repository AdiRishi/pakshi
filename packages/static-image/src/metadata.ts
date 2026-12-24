/** Finds the EXIF data of a JPEG or WebP, which starts with a TIFF header. */
function exifOffset(view: DataView, text: (offset: number, length: number) => string) {
  if (view.getUint16(0) === 0xffd8) {
    // Metadata comes before the image data, in segments that say how long they are.
    for (let offset = 2; view.getUint8(offset) === 0xff && view.getUint8(offset + 1) !== 0xda;) {
      if (view.getUint8(offset + 1) === 0xe1 && text(offset + 4, 6) === "Exif\0\0")
        return offset + 10;
      offset += 2 + view.getUint16(offset + 2);
    }
    return undefined;
  }
  if (text(0, 4) !== "RIFF" || text(8, 4) !== "WEBP") return undefined;
  for (let offset = 12; offset + 8 <= view.byteLength;) {
    const length = view.getUint32(offset + 4, true);
    if (text(offset, 4) === "EXIF") return offset + (text(offset + 8, 6) === "Exif\0\0" ? 14 : 8);
    offset += 8 + length + (length % 2);
  }
  return undefined;
}

const orientationTag = 0x0112;

/** Where the EXIF data holds orientations, as 16-bit numbers. The first one counts. */
function orientationsIn(view: DataView, tiff: number) {
  const little = view.getUint16(tiff) === 0x4949;
  const directory = tiff + view.getUint32(tiff + 4, little);
  const offsets: number[] = [];
  for (let entry = 0; entry < view.getUint16(directory, little); entry++) {
    const offset = directory + 2 + entry * 12;
    if (view.getUint16(offset, little) === orientationTag) offsets.push(offset + 8);
  }
  return { offsets, little };
}

/** Reads the orientation of a photo and replaces it with a neutral one in these bytes. */
function takeOrientation(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (offset: number, length: number) =>
    String.fromCharCode(...bytes.subarray(offset, offset + length));
  try {
    const tiff = exifOffset(view, text);
    if (tiff === undefined) return 1;
    const { offsets, little } = orientationsIn(view, tiff);
    const [first] = offsets.map((offset) => view.getUint16(offset, little));
    for (const offset of offsets) view.setUint16(offset, 1, little);
    return first ?? 1;
  } catch (error) {
    // The metadata ends too early, so nothing else can read an orientation from it either.
    if (error instanceof RangeError) return 1;
    throw error;
  }
}

export const orientationOf = (image: Uint8Array) => takeOrientation(new Uint8Array(image));

export interface Turn {
  readonly flip?: "h" | "v";
  readonly rotate?: 90 | 180 | 270;
}

export interface Upright {
  readonly bytes: Uint8Array;
  readonly turn: Turn;
}

/** What makes each EXIF orientation upright. The flip comes first. */
const turns = new Map<number, Turn>([
  [2, { flip: "h" }],
  [3, { rotate: 180 }],
  [4, { flip: "v" }],
  [5, { flip: "h", rotate: 270 }],
  [6, { rotate: 90 }],
  [7, { flip: "h", rotate: 90 }],
  [8, { rotate: 270 }],
]);

/**
 * Says how to turn a photo upright, and returns it with a neutral orientation. Whatever reads
 * the result cannot turn it a second time.
 */
export function untilt(image: Uint8Array): Upright {
  const bytes = new Uint8Array(image);
  return { turn: turns.get(takeOrientation(bytes)) ?? {}, bytes };
}

const metadataFlags = 0x08 | 0x04;

/** Removes the EXIF and XMP chunks of a WebP, which can hold a location. */
export function withoutMetadata(webp: Uint8Array): Uint8Array {
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  const kept: Uint8Array[] = [];
  for (let offset = 12; offset + 8 <= webp.byteLength;) {
    const name = String.fromCharCode(...webp.subarray(offset, offset + 4));
    const length = view.getUint32(offset + 4, true);
    const end = Math.min(offset + 8 + length + (length % 2), webp.byteLength);
    const chunk = new Uint8Array(webp.subarray(offset, end));
    if (name === "VP8X" && chunk[8] !== undefined) chunk[8] &= ~metadataFlags;
    if (name !== "EXIF" && name !== "XMP ") kept.push(chunk);
    offset = end;
  }
  const size = kept.reduce((total, chunk) => total + chunk.byteLength, 12);
  const result = new Uint8Array(size);
  result.set(webp.subarray(0, 12));
  new DataView(result.buffer).setUint32(4, size - 8, true);
  let at = 12;
  for (const chunk of kept) {
    result.set(chunk, at);
    at += chunk.byteLength;
  }
  return result;
}
