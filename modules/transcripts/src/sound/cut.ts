import { staffRefusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { cutMp3, readFrame } from "./mp3.ts";
import { cutMp4 } from "./mp4.ts";
import type { Piece, Place } from "./piece.ts";
import type { Recording } from "./recording.ts";
import { cutWav } from "./wav.ts";

/** What the model hears in one go. It is about five minutes of what a browser or a phone records. */
const mostWholeMb = 5;

/** The next piece, for a file that can be cut. */
const cutKnown = Effect.fnUntraced(function* (recording: Recording, from: Place, most: number) {
  const start = yield* recording.read([{ offset: 0, length: 12 }]);
  const words = new TextDecoder("latin1").decode(start);
  if (["ftyp", "moov", "mdat", "wide"].includes(words.slice(4, 8)))
    return yield* cutMp4(recording, from, most);
  if (words.startsWith("RIFF") && words.endsWith("WAVE"))
    return yield* cutWav(recording, from, most);
  if (words.startsWith("ID3") || readFrame(start, 0)) return yield* cutMp3(recording, from, most);
  return undefined;
});

/** The next piece of a recording. A short one that Pakshi can't cut goes to the model as it is. */
export const cut = Effect.fn("transcripts.cut")(function* (
  recording: Recording,
  type: string,
  from: Place,
  /** How many seconds the piece can have. */
  most: number,
) {
  const piece = yield* cutKnown(recording, from, most);
  if (piece) return piece;
  if (recording.bytes > mostWholeMb * 1024 * 1024)
    return yield* staffRefusal("invalid", {
      en: `Pakshi can't cut this kind of file into pieces, and it is too large to hear in one go. Save it as MP4, M4A or MP3, or as a file of less than ${mostWholeMb} MB.`,
      fr: `Pakshi ne peut pas découper ce type de fichier, et il est trop lourd pour être écouté en une fois. Enregistrez-le en MP4, M4A ou MP3, ou dans un fichier de moins de ${mostWholeMb} Mo.`,
    });
  return {
    sound: yield* recording.read([{ offset: 0, length: recording.bytes }]),
    type,
    seconds: Infinity,
    isLast: true,
    placeAt: () => ({ at: 0, byte: recording.bytes, share: 1 }),
  } satisfies Piece;
});
