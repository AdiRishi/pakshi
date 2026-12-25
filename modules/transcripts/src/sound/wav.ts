import * as Effect from "effect/Effect";

import { aDay, mostPieceBytes, type Piece, type Place } from "./piece.ts";
import type { Recording } from "./recording.ts";
import { cantRead, tooLong } from "./refusals.ts";

const viewOf = ({ buffer, byteOffset, byteLength }: Uint8Array<ArrayBuffer>) =>
  new DataView(buffer, byteOffset, byteLength);
const nameIn = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes.subarray(0, 4));

/** The parts that a WAV file has after its first 12 bytes. */
const readHeader = Effect.fnUntraced(function* ({ read, bytes }: Recording) {
  let format: Uint8Array<ArrayBuffer> | undefined;
  for (let offset = 12; offset + 8 < bytes;) {
    const head = yield* read([{ offset, length: 8 }]);
    const length = viewOf(head).getUint32(4, true);
    offset += 8;
    if (nameIn(head) === "fmt ") format = yield* read([{ offset, length }]);
    // A recorder that was switched off left the length open.
    if (nameIn(head) === "data" && format)
      return { format, sound: { offset, length: Math.min(length || Infinity, bytes - offset) } };
    offset += length + (length % 2);
  }
  return yield* cantRead();
});

/** What stands before the sound in a WAV of its own. */
function headerFor(format: Uint8Array, length: number) {
  const header = new Uint8Array(28 + format.length);
  const view = viewOf(header);
  const write = (at: number, name: string) => header.set(new TextEncoder().encode(name), at);
  write(0, "RIFF");
  view.setUint32(4, header.length + length - 8, true);
  write(8, "WAVEfmt ");
  view.setUint32(16, format.length, true);
  header.set(format, 20);
  write(20 + format.length, "data");
  view.setUint32(24 + format.length, length, true);
  return header;
}

/** From the sound of a telephone to 32 channels of the best. */
const bytesASecond = { least: 1_000, most: 50_000_000 };

/** In a WAV every second has the same size. */
export const cutWav = Effect.fnUntraced(function* (
  recording: Recording,
  from: Place,
  most: number,
) {
  const { format, sound } = yield* readHeader(recording);
  const perSecond = viewOf(format).getUint32(8, true);
  const frame = viewOf(format).getUint16(12, true);
  if (!frame || perSecond < bytesASecond.least || perSecond > bytesASecond.most)
    return yield* cantRead();
  const total = sound.length / perSecond;
  if (total >= aDay) return yield* tooLong();
  const whole = (bytes: number) => bytes - (bytes % frame);
  const start = Math.min(whole(Math.round(from.at * perSecond)), sound.length);
  const length = Math.min(whole(Math.min(most * perSecond, mostPieceBytes)), sound.length - start);
  const seconds = length / perSecond;
  return {
    sound: length
      ? [
          headerFor(format, length),
          yield* recording.read([{ offset: sound.offset + start, length }]),
        ]
      : [],
    type: "audio/wav",
    seconds,
    isLast: start + length >= sound.length,
    delay: 0,
    uncut: null,
    placeAt: (after) => {
      const at = from.at + Math.min(after, seconds);
      return { at, byte: 0, share: Math.min(at / total, 1) };
    },
  } satisfies Piece;
});
