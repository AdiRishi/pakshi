import * as Effect from "effect/Effect";

import type { Piece, Place } from "./piece.ts";
import type { Recording } from "./recording.ts";
import { cantRead } from "./refusals.ts";

/** In thousands of bits a second, by the number in a frame's header. */
const bitrates = {
  mpeg1: [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  mpeg2: [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const rates = [44_100, 48_000, 32_000];

/** An MP3 has at most 320,000 bits a second, and a frame at most 1,441 bytes. */
const mostBytesIn = (seconds: number) => seconds * 40_000 + 1_441;

/** Reads the three bytes with which each frame starts, or says that no frame starts here. */
export function readFrame(bytes: Uint8Array, at: number) {
  const second = bytes[at + 1] ?? 0;
  const third = bytes[at + 2] ?? 0;
  if (bytes[at] !== 0xff || second >> 5 !== 7 || ((second >> 1) & 3) !== 1) return undefined;
  const version = (second >> 3) & 3;
  const bitrate = bitrates[version === 3 ? "mpeg1" : "mpeg2"][(third >> 4) - 1];
  const fullRate = rates[(third >> 2) & 3];
  if (version === 1 || !bitrate || !fullRate) return undefined;
  const rate = fullRate / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const samples = version === 3 ? 1152 : 576;
  return {
    length: Math.floor((samples * bitrate * 125) / rate) + ((third >> 1) & 1),
    seconds: samples / rate,
  };
}

/** The size of what a program wrote about the recording before it starts, such as a cover. */
function sizeOfTag(start: Uint8Array, bytes: number) {
  if (new TextDecoder("latin1").decode(start.subarray(0, 3)) !== "ID3") return 0;
  const size = start.subarray(6, 10).reduce((sum, byte) => sum * 128 + byte, 0) + 10;
  return size < bytes ? size : 0;
}

interface Frame {
  readonly at: number;
  readonly byte: number;
}

/** Lists the frames for so many seconds, and says where it stopped looking. */
function listFrames(bytes: Uint8Array, most: number) {
  const frames: Frame[] = [];
  let seconds = 0;
  let end = 0;
  let byte = 0;
  while (byte < bytes.length && seconds < most) {
    const frame = readFrame(bytes, byte);
    const next = byte + (frame?.length ?? 1);
    // Something else, such as a tag, can look like a frame but has none after it.
    if (!frame || (next < bytes.length - 4 && !readFrame(bytes, next))) {
      byte += 1;
      continue;
    }
    if (next > bytes.length) break;
    frames.push({ at: seconds, byte });
    seconds += frame.seconds;
    byte = next;
    end = next;
  }
  return { frames, seconds, end, stopped: byte };
}

/**
 * Every frame of an MP3 says how long it is, and each can start a file. Something else can be between
 * them, such as the cover of a second MP3 that somebody joined to the first.
 */
export const cutMp3 = Effect.fnUntraced(function* (
  recording: Recording,
  start: Uint8Array,
  from: Place,
  most: number,
) {
  let offset = Math.max(from.byte, sizeOfTag(start, recording.bytes));
  for (;;) {
    const bytes = yield* recording.read([{ offset, length: mostBytesIn(most) }]);
    const { frames, seconds, end, stopped } = listFrames(bytes, most);
    const isAtEnd = offset + bytes.length >= recording.bytes;
    const [first] = frames;
    if (!first && !isAtEnd) {
      offset += stopped;
      continue;
    }
    if (!first && from.at === 0) return yield* cantRead();
    const window = offset;
    const place = (after: number, byte: number): Place => ({
      at: from.at + after,
      byte: window + byte,
      share: (window + byte) / recording.bytes,
    });
    return {
      sound: first ? [bytes.subarray(first.byte, end)] : [],
      type: "audio/mpeg",
      seconds,
      isLast: isAtEnd && seconds < most,
      delay: 0,
      uncut: null,
      placeAt: (after) => {
        const next = frames.find(({ at }) => at >= after);
        return next ? place(next.at, next.byte) : place(seconds, stopped);
      },
    } satisfies Piece;
  }
});
