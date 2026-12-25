import * as Effect from "effect/Effect";

import type { Recording } from "./recording.ts";

/** An MP4 is made of boxes with a name of four letters, and most of them have boxes inside. */
export interface Box {
  readonly name: string;
  readonly view: DataView<ArrayBuffer>;
}

const nameAt = (view: DataView, at: number) =>
  String.fromCharCode(...[0, 1, 2, 3].map((index) => view.getUint8(at + index)));

/** The length of a box with its head, and that of the head. */
function sizeOf(head: DataView, left: number) {
  const size = head.getUint32(0);
  if (size === 1) return { size: Number(head.getBigUint64(8)), start: 16 };
  return { size: size || left, start: 8 };
}

export function boxesIn(view: DataView<ArrayBuffer>, from = 0): readonly Box[] {
  const boxes: Box[] = [];
  for (let at = from; at + 16 <= view.byteLength;) {
    const left = view.byteLength - at;
    const { size, start } = sizeOf(new DataView(view.buffer, view.byteOffset + at, left), left);
    if (size < start || size > left) break;
    boxes.push({
      name: nameAt(view, at + 4),
      view: new DataView(view.buffer, view.byteOffset + at + start, size - start),
    });
    at += size;
  }
  return boxes;
}

/** Follows the names down, such as `mdia`, `minf`, `stbl`. */
export const findBox = (view: DataView<ArrayBuffer>, ...names: readonly string[]) =>
  names.reduce<DataView<ArrayBuffer> | undefined>(
    (outer, name) => outer && boxesIn(outer).find((box) => box.name === name)?.view,
    view,
  );

/** Finds a box at the top of the file, where the film itself can be gigabytes. */
export const findInFile = Effect.fnUntraced(function* ({ read, bytes }: Recording, wanted: string) {
  for (let offset = 0; offset + 16 <= bytes;) {
    const { buffer, byteOffset } = yield* read([{ offset, length: 16 }]);
    const head = new DataView(buffer, byteOffset, 16);
    const { size, start } = sizeOf(head, bytes - offset);
    if (size < start) return undefined;
    if (nameAt(head, 4) === wanted) {
      const inside = yield* read([{ offset: offset + start, length: size - start }]);
      return new DataView(inside.buffer, inside.byteOffset, inside.byteLength);
    }
    offset += size;
  }
  return undefined;
});
