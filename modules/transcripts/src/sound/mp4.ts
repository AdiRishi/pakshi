import * as Effect from "effect/Effect";

import { aacFile, readAacFormat } from "./aac.ts";
import { boxesIn, findBox, findInFile } from "./boxes.ts";
import { aDay, mostPieceBytes, type Piece, type Place, type Uncut } from "./piece.ts";
import { endOf, type Recording, type Slice } from "./recording.ts";
import { cantRead, noSound, notComplete, tooLong } from "./refusals.ts";

type View = DataView<ArrayBuffer>;

/** The word "soun", which names the kind of a track. */
const isSound = 0x73_6f_75_6e;

/** How many units of a clock are a second, in `mdhd` and `mvhd`. */
const perSecondIn = (head: View) => head.getUint32(head.getUint8(0) === 1 ? 20 : 12);

/** An edit without a picture or sound at the start of a track is how long it waits. */
function delayOf(film: View, track: View) {
  const edits = findBox(track, "edts", "elst");
  const clock = findBox(film, "mvhd");
  if (!edits || !clock || edits.getUint32(4) === 0) return 0;
  const isLong = edits.getUint8(0) === 1;
  const length = isLong ? Number(edits.getBigUint64(8)) : edits.getUint32(8);
  const from = isLong ? Number(edits.getBigInt64(16)) : edits.getInt32(12);
  return from === -1 ? length / perSecondIn(clock) : 0;
}

/** Where each frame of the sound is in the file, from tables that can have millions of numbers. */
function openFrames(table: View, bytes: number) {
  const sizes = findBox(table, "stsz");
  const groups = findBox(table, "stsc");
  const near = findBox(table, "stco");
  const offsets = near ?? findBox(table, "co64");
  if (!sizes || !groups || !offsets) return undefined;
  const same = sizes.getUint32(4);
  const room = same ? bytes / same : (sizes.byteLength - 12) / 4;
  const count = Math.min(sizes.getUint32(8), Math.floor(room));
  const chunks = offsets.getUint32(4);
  if (!count || !chunks) return undefined;

  const sizeOf = (frame: number) => same || sizes.getUint32(12 + frame * 4);
  const offsetOf = (chunk: number) =>
    near ? offsets.getUint32(8 + chunk * 4) : Number(offsets.getBigUint64(8 + chunk * 8));
  const groupCount = groups.getUint32(4);
  const startOf = (group: number) =>
    group < groupCount ? groups.getUint32(8 + group * 12) - 1 : Infinity;

  return {
    count,
    /** The film goes on where the file has ended. */
    isBroken: offsetOf(chunks - 1) >= bytes,
    /** At most so many frames, from the number `first`. */
    take(first: number, most: number) {
      const frames: Slice[] = [];
      let frame = 0;
      let group = 0;
      for (let chunk = 0; chunk < chunks && frames.length < most; chunk += 1) {
        if (startOf(group + 1) <= chunk) group += 1;
        const end = Math.min(frame + groups.getUint32(12 + group * 12), count);
        if (end <= first) {
          frame = end;
          continue;
        }
        let offset = offsetOf(chunk);
        for (; frame < end && frames.length < most; frame += 1) {
          const length = sizeOf(frame);
          if (frame >= first) frames.push({ offset, length });
          offset += length;
        }
      }
      return frames;
    },
  };
}

function openTrack(media: View, bytes: number) {
  const head = findBox(media, "mdhd");
  const table = findBox(media, "minf", "stbl");
  const description = table && findBox(table, "stsd");
  const times = table && findBox(table, "stts");
  if (!head || !description || !times) return undefined;
  const format = readAacFormat(
    new Uint8Array(description.buffer, description.byteOffset, description.byteLength),
  );
  if (!format) return undefined;
  // A film in fragments has empty tables here.
  const frames = openFrames(table, bytes);
  // Every frame of AAC has the same length, apart from the last one.
  const frameSeconds = frames ? times.getUint32(12) / perSecondIn(head) : 0;
  return { format, frames, frameSeconds };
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

const inFragments: Uncut = {
  uncut: {
    en: "This MP4 was recorded in fragments, as screen recorders and browsers do it.",
    fr: "Ce MP4 a été enregistré en fragments, comme le font les enregistreurs d'écran et les navigateurs.",
  },
};
const notAac: Uncut = {
  uncut: { en: "The sound in this file isn't AAC.", fr: "Le son de ce fichier n'est pas en AAC." },
};

/** The longest frame that AAC can have, with its head. */
const mostFrameBytes = 8184;

/**
 * Takes the sound out of a film, or out of an M4A. It copies the frames of the sound and decodes
 * nothing.
 */
export const cutMp4 = Effect.fnUntraced(function* (
  recording: Recording,
  from: Place,
  most: number,
) {
  const film = yield* findInFile(recording, "moov");
  if (!film) return yield* notComplete();
  const tracks = boxesIn(film).flatMap(({ name, view }) => {
    const media = name === "trak" ? findBox(view, "mdia") : undefined;
    return media && findBox(media, "hdlr")?.getUint32(8) === isSound
      ? [{ track: openTrack(media, recording.bytes), delay: delayOf(film, view) }]
      : [];
  });
  const all = [...tracks];
  if (!all.length) return yield* noSound();
  // A new iPhone writes a second track for headphones, which isn't AAC.
  const found = all.find(({ track }) => track);
  if (!found?.track) return notAac;
  const { track, delay } = found;
  const { format, frames, frameSeconds } = track;
  if (!frames) return inFragments;
  // From 1,024 samples at 96,000 a second to 2,048 at 8,000.
  if (!(frameSeconds > 0.005 && frameSeconds < 0.5)) return yield* cantRead();
  if (frames.count * frameSeconds >= aDay) return yield* tooLong();
  if (frames.isBroken) return yield* notComplete();

  const first = Math.round(from.at / frameSeconds);
  const chosen: Slice[] = [];
  let bytes = 0;
  for (const frame of frames.take(first, Math.ceil(most / frameSeconds))) {
    if (frame.length > mostFrameBytes) return yield* cantRead();
    bytes += frame.length;
    if (bytes > mostPieceBytes) break;
    chosen.push(frame);
  }
  const sound = yield* recording.read(joined(chosen));
  const lengths = chosen.map(({ length }) => length);
  if (sound.length < lengths.reduce((sum, length) => sum + length, 0)) return yield* notComplete();
  const seconds = chosen.length * frameSeconds;
  return {
    sound: [aacFile(format, sound, lengths)],
    type: "audio/aac",
    seconds,
    isLast: first + chosen.length >= frames.count,
    delay,
    uncut: null,
    placeAt: (after) => {
      const next = first + Math.round(Math.min(after, seconds) / frameSeconds);
      return { at: next * frameSeconds, byte: 0, share: next / frames.count };
    },
  } satisfies Piece;
});
