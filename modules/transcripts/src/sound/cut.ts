import * as Effect from "effect/Effect";

import { cutMp3, readFrame } from "./mp3.ts";
import { cutMp4 } from "./mp4.ts";
import { aDay, type Piece, type Place, type Uncut } from "./piece.ts";
import type { Recording } from "./recording.ts";
import { cantRead, tooLargeAtOnce, tooLong } from "./refusals.ts";
import { cutWav } from "./wav.ts";

/** What the model hears in one go. It is about five minutes of what a browser or a phone records. */
const mostWhole = 5 * 1024 * 1024;
/** What a file that isn't cut may have for a second of speech. Few have less. */
const leastBytesASecond = 2_000;

const anotherKind: Uncut = {
  uncut: {
    en: "This isn't an MP4, an M4A, an MP3 or a WAV.",
    fr: "Ce n'est ni un MP4, ni un M4A, ni un MP3, ni un WAV.",
  },
};

const cutKnown = Effect.fnUntraced(function* (recording: Recording, from: Place, most: number) {
  const start = yield* recording.read([{ offset: 0, length: 12 }]);
  const words = new TextDecoder("latin1").decode(start);
  if (["ftyp", "moov", "mdat", "wide"].includes(words.slice(4, 8)))
    return yield* cutMp4(recording, from, most);
  if (words.startsWith("RIFF") && words.endsWith("WAVE"))
    return yield* cutWav(recording, from, most);
  if (words.startsWith("ID3") || readFrame(start, 0))
    return yield* cutMp3(recording, start, from, most);
  return anotherKind;
});

/** The next piece of a recording. A short one that Pakshi can't cut goes to the model as it is. */
export const cut = Effect.fn("transcripts.cut")(function* (
  recording: Recording,
  type: string,
  from: Place,
  /** How many seconds the piece can have. */
  most: number,
) {
  // An MP3 doesn't say its length before.
  if (from.at >= aDay) return yield* tooLong();
  const piece: Piece | Uncut = yield* cutKnown(recording, from, most).pipe(
    // A damaged file sends the code that reads it to places that aren't there.
    Effect.catchDefect((defect) =>
      Effect.andThen(Effect.logWarning("A recording is damaged", defect), cantRead()),
    ),
  );
  if ("sound" in piece) return piece;
  const { uncut } = piece;
  if (recording.bytes > mostWhole) return yield* tooLargeAtOnce(uncut);
  return {
    sound: [yield* recording.read([{ offset: 0, length: recording.bytes }])],
    type,
    seconds: recording.bytes / leastBytesASecond,
    isLast: true,
    delay: 0,
    uncut,
    placeAt: () => ({ at: 0, byte: recording.bytes, share: 1 }),
  } satisfies Piece;
});
