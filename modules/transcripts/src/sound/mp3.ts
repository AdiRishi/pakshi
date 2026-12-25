import * as Effect from "effect/Effect";

import { type Piece, type Place } from "./piece.ts";
import type { Recording } from "./recording.ts";

/** In thousands of bits a second, by the number in a frame's header. */
const bitrates = {
  mpeg1: [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  mpeg2: [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const rates = [44_100, 48_000, 32_000];

/** An MP3 has at most 320,000 bits a second, and a frame at most 1,441 bytes. */
const mostBytesIn = (seconds: number) => seconds * 40_000 + 1_441;

/** Reads the four bytes with which each frame starts, or says that no frame starts here. */
export function readFrame(bytes: Uint8Array, at: number) {
  const [first = 0, second = 0, third = 0] = bytes.subarray(at, at + 3);
  const version = (second >> 3) & 3;
  const isLayer3 = first === 0xff && second >> 5 === 7 && ((second >> 1) & 3) === 1;
  const bitrate = bitrates[version === 3 ? "mpeg1" : "mpeg2"][(third >> 4) - 1];
  const fullRate = rates[(third >> 2) & 3];
  if (!isLayer3 || version === 1 || !bitrate || !fullRate) return undefined;
  const rate = fullRate / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const samples = version === 3 ? 1152 : 576;
  return {
    length: Math.floor((samples * bitrate * 125) / rate) + ((third >> 1) & 1),
    seconds: samples / rate,
  };
}

/** The size of what a program wrote about the recording before it starts, such as a cover. */
function sizeOfTags(start: Uint8Array) {
  if (new TextDecoder().decode(start.subarray(0, 3)) !== "ID3") return 0;
  return start.subarray(6, 10).reduce((size, byte) => size * 128 + byte, 0) + 10;
}

/** Every frame of an MP3 says how long it is, and each can start a file. */
export const cutMp3 = Effect.fnUntraced(function* (
  recording: Recording,
  from: Place,
  most: number,
) {
  const start = yield* recording.read([{ offset: 0, length: 10 }]);
  const offset = Math.max(from.byte, sizeOfTags(start));
  const bytes = yield* recording.read([{ offset, length: mostBytesIn(most) }]);
  const frames: { readonly at: number; readonly byte: number }[] = [];
  let seconds = 0;
  let byte = 0;
  while (byte < bytes.length && seconds < most) {
    const frame = readFrame(bytes, byte);
    // Something else, such as a tag at the end, can look like a frame but has none after it.
    const isFrame =
      frame && (byte + frame.length >= bytes.length - 4 || readFrame(bytes, byte + frame.length));
    if (!isFrame) {
      byte += 1;
      continue;
    }
    if (byte + frame.length > bytes.length) break;
    frames.push({ at: seconds, byte });
    seconds += frame.seconds;
    byte += frame.length;
  }
  const end = offset + byte;
  const place = (at: number, byte: number): Place => ({
    at: from.at + at,
    byte,
    share: byte / recording.bytes,
  });
  return {
    sound: frames.length ? bytes.subarray(0, byte) : new Uint8Array(),
    type: "audio/mpeg",
    seconds,
    isLast: seconds < most,
    placeAt: (after) => {
      const next = frames.find(({ at }) => at >= after);
      return next ? place(next.at, offset + next.byte) : place(seconds, end);
    },
  } satisfies Piece;
});
