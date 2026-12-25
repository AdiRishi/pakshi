import { staffRefusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { aacFile, readAacFormat } from "./aac.ts";
import { boxesIn, findBox, findInFile } from "./boxes.ts";
import { mostPieceBytes, type Piece, type Place } from "./piece.ts";
import { endOf, type Recording, type Slice } from "./recording.ts";

/** Reads a table of numbers with four bytes each, which starts after its length. */
const numbersIn = (view: DataView, columns: number) =>
  Array.from({ length: view.getUint32(4) }, (_, row) =>
    Array.from({ length: columns }, (_, column) =>
      view.getUint32(8 + (row * columns + column) * 4),
    ),
  );

/** Where each frame of the sound is in the file. */
function framesIn(table: DataView<ArrayBuffer>): readonly Slice[] {
  const sizes = findBox(table, "stsz");
  const groups = findBox(table, "stsc");
  const near = findBox(table, "stco");
  const far = findBox(table, "co64");
  if (!sizes || !groups || !(near ?? far)) return [];
  const chunks = near
    ? numbersIn(near, 1).map(([offset = 0]) => offset)
    : numbersIn(far ?? sizes, 2).map(([high = 0, low = 0]) => high * 2 ** 32 + low);
  const same = sizes.getUint32(4);
  const count = sizes.getUint32(8);
  const sizeOf = (frame: number) => same || sizes.getUint32(12 + frame * 4);
  const perChunk = numbersIn(groups, 3);
  const frames: Slice[] = [];
  let group = 0;
  for (const [index, start] of chunks.entries()) {
    if ((perChunk[group + 1]?.[0] ?? Infinity) <= index + 1) group += 1;
    let offset = start;
    for (let left = perChunk[group]?.[1] ?? 0; left > 0 && frames.length < count; left -= 1) {
      const length = sizeOf(frames.length);
      frames.push({ offset, length });
      offset += length;
    }
  }
  return frames;
}

/** The word "soun", which names the kind of a track. */
const isSound = 0x73_6f_75_6e;

const findSound = (film: DataView<ArrayBuffer>) =>
  boxesIn(film).flatMap(({ name, view }) => {
    const media = name === "trak" ? findBox(view, "mdia") : undefined;
    return media && findBox(media, "hdlr")?.getUint32(8) === isSound ? [media] : [];
  });

function openTrack(media: DataView<ArrayBuffer>) {
  const head = findBox(media, "mdhd");
  const table = findBox(media, "minf", "stbl");
  const description = table && findBox(table, "stsd");
  const times = table && findBox(table, "stts");
  if (!head || !description || !times) return undefined;
  const format = readAacFormat(
    new Uint8Array(description.buffer, description.byteOffset, description.byteLength),
  );
  // Every frame of AAC has the same length, apart from the last one.
  const length = numbersIn(times, 2)[0]?.[1];
  const frames = framesIn(table);
  if (!format || !length || !frames.length) return undefined;
  const perSecond = head.getUint32(head.getUint8(0) === 1 ? 20 : 12);
  return { format, frames, frameSeconds: length / perSecond };
}

const joined = (frames: readonly Slice[]) => {
  const slices: Slice[] = [];
  for (const frame of frames) {
    const last = slices.at(-1);
    if (last && endOf(last) === frame.offset)
      slices[slices.length - 1] = { offset: last.offset, length: last.length + frame.length };
    else slices.push(frame);
  }
  return slices;
};

/**
 * Takes the sound out of a film, or out of an M4A. It copies the frames of the sound and decodes
 * nothing. `undefined` if the sound isn't AAC, or if the file was made in fragments.
 */
export const cutMp4 = Effect.fnUntraced(function* (
  recording: Recording,
  from: Place,
  most: number,
) {
  const film = yield* findInFile(recording, "moov");
  if (!film) return undefined;
  const tracks = findSound(film);
  if (!tracks.length)
    return yield* staffRefusal("invalid", {
      en: "This film has no sound.",
      fr: "Ce film n'a pas de son.",
    });
  // A new iPhone writes a second track for headphones, which isn't AAC.
  const track = tracks.flatMap((media) => openTrack(media) ?? [])[0];
  if (!track) return undefined;
  const { format, frames, frameSeconds } = track;
  const first = Math.round(from.at / frameSeconds);
  const chosen: Slice[] = [];
  let bytes = 0;
  for (const frame of frames.slice(first, first + Math.ceil(most / frameSeconds))) {
    bytes += frame.length;
    if (bytes > mostPieceBytes) break;
    chosen.push(frame);
  }
  const sound = yield* recording.read(joined(chosen));
  const seconds = chosen.length * frameSeconds;
  return {
    sound: aacFile(
      format,
      sound,
      chosen.map(({ length }) => length),
    ),
    type: "audio/aac",
    seconds,
    isLast: first + chosen.length >= frames.length,
    placeAt: (after) => {
      const next = first + Math.round(Math.min(after, seconds) / frameSeconds);
      return { at: next * frameSeconds, byte: 0, share: next / frames.length };
    },
  } satisfies Piece;
});
