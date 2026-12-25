import * as Effect from "effect/Effect";

import { mostPieceBytes, type Piece, type Place } from "./piece.ts";
import type { Recording } from "./recording.ts";

const viewOf = ({ buffer, byteOffset, byteLength }: Uint8Array<ArrayBuffer>) =>
  new DataView(buffer, byteOffset, byteLength);
const nameIn = (bytes: Uint8Array) => new TextDecoder().decode(bytes.subarray(0, 4));

/** The parts that a WAV file has after its first 12 bytes. */
const readHeader = Effect.fnUntraced(function* ({ read, bytes }: Recording) {
  let format: Uint8Array<ArrayBuffer> | undefined;
  for (let offset = 12; offset < bytes;) {
    const head = yield* read([{ offset, length: 8 }]);
    if (head.length < 8) break;
    const length = viewOf(head).getUint32(4, true);
    offset += 8;
    if (nameIn(head) === "fmt ") format = yield* read([{ offset, length }]);
    // A recorder that was switched off left the length open.
    if (nameIn(head) === "data" && format)
      return { format, sound: { offset, length: Math.min(length || Infinity, bytes - offset) } };
    offset += length + (length % 2);
  }
  return undefined;
});

function wavFile(format: Uint8Array, sound: Uint8Array) {
  const file = new Uint8Array(28 + format.length + sound.length);
  const view = viewOf(file);
  const name = (at: number, name: string) => file.set(new TextEncoder().encode(name), at);
  name(0, "RIFF");
  view.setUint32(4, file.length - 8, true);
  name(8, "WAVEfmt ");
  view.setUint32(16, format.length, true);
  file.set(format, 20);
  name(20 + format.length, "data");
  view.setUint32(24 + format.length, sound.length, true);
  file.set(sound, 28 + format.length);
  return file;
}

/** In a WAV every second has the same size. `undefined` if it is damaged. */
export const cutWav = Effect.fnUntraced(function* (
  recording: Recording,
  from: Place,
  most: number,
) {
  const header = yield* readHeader(recording);
  if (!header) return undefined;
  const { format, sound } = header;
  const perSecond = viewOf(format).getUint32(8, true);
  const frame = viewOf(format).getUint16(12, true);
  if (!perSecond || !frame) return undefined;
  const whole = (seconds: number) => Math.floor((seconds * perSecond) / frame) * frame;
  const start = Math.min(whole(from.at), sound.length);
  const largest = Math.min(whole(most), mostPieceBytes - (mostPieceBytes % frame));
  const length = Math.min(largest, sound.length - start);
  const total = sound.length / perSecond;
  const seconds = length / perSecond;
  return {
    sound: length
      ? wavFile(format, yield* recording.read([{ offset: sound.offset + start, length }]))
      : new Uint8Array(),
    type: "audio/wav",
    seconds,
    isLast: start + length >= sound.length,
    placeAt: (after) => {
      const at = from.at + Math.min(after, seconds);
      return { at, byte: 0, share: Math.min(at / total, 1) };
    },
  } satisfies Piece;
});
