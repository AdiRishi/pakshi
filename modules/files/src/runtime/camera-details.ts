const startOfPixels = 0xffda;
/** Exif and XMP, Photoshop's data, and comments. */
const details = [0xe1, 0xed, 0xfe];

/** Exif data that says how a photo is turned, and nothing else. */
const turned = (orientation: number) =>
  // prettier-ignore
  Uint8Array.of(
    0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, // Exif
    0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, // A list with one entry
    0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0,
  );

/**
 * Removes what a phone adds to a JPEG, such as the place where it was taken. The pixels stay as they
 * are. It throws a `RangeError` if the file ends too early.
 */
export function withoutCameraDetails(jpeg: Uint8Array<ArrayBuffer>, orientation: number): Blob {
  const view = new DataView(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength);
  const kept = [jpeg.subarray(0, 2)];
  if (orientation !== 1) kept.push(turned(orientation));
  let at = 2;
  while (view.getUint16(at) !== startOfPixels) {
    const marker = view.getUint8(at + 1);
    if (view.getUint8(at) !== 0xff) throw new RangeError("A JPEG is damaged.");
    // Any number of these may stand before a marker.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    const end = at + 2 + view.getUint16(at + 2);
    if (!details.includes(marker)) kept.push(jpeg.subarray(at, end));
    at = end;
  }
  kept.push(jpeg.subarray(at));
  return new Blob(kept);
}
