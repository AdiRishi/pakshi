import type { Phrase, Word } from "../listening/listening.ts";
import type { Piece } from "../sound/piece.ts";

/**
 * The model takes about eight seconds for this much, and twice as long when it is busy. On Pakshi
 * Cloud a job has thirty.
 */
export const pieceSeconds = 90;
/** Whisper hears half a minute at a time. */
const shortSeconds = 30;

/**
 * Whisper can only write so much for half a minute. That is enough for English and French, and too
 * little for Hindi. It leaves out the rest, and the last word that it wrote then lasts until the end.
 * Nobody says a word for so many seconds, apart from singers.
 */
const tooLong = 3;

/** The sound can end in the middle of a word or a sentence. */
const cutsOff = 2;

/** A piece has to come further than this, or the next one would be the same again. */
const leastSeconds = 1;

/** Until where to believe what the model heard in a piece. The next one starts there. */
export function readUntil({ isLast, seconds }: Piece, phrases: readonly Phrase[]) {
  const words = phrases.flat();
  const lost = words.find(({ start, end }) => start > leastSeconds && end - start > tooLong);
  if (lost) return { end: lost.start, isLast: false, next: shortSeconds };
  const last = words.at(-1);
  const isCut = !isLast && last && last.start > leastSeconds && last.end > seconds - cutsOff;
  if (!isCut) return { end: seconds, isLast };
  // The model reads a whole sentence better than its end, if that isn't most of the piece.
  const sentence = phrases.at(-1)?.[0]?.start ?? 0;
  return { end: sentence > seconds / 2 ? sentence : last.start, isLast };
}

const lineSeconds = { good: 5, most: 8 };
const endsPart = /[\p{P}]$/u;

/** Cuts long sentences, so that each line fits on a film and is easy to correct. */
function* cutIntoLines(phrase: Phrase) {
  let line: Word[] = [];
  for (const word of phrase) {
    line.push(word);
    const seconds = word.end - (line[0]?.start ?? 0);
    if (seconds < lineSeconds.good) continue;
    if (seconds < lineSeconds.most && !endsPart.test(word.text.trim())) continue;
    yield line;
    line = [];
  }
  if (line.length) yield line;
}

export const toMilliseconds = (seconds: number) => Math.round(seconds * 1000) / 1000;

/** The lines of a piece that starts at the second `at`. */
export const linesUntil = (end: number, phrases: readonly Phrase[], at: number) =>
  phrases
    .map((phrase) => phrase.filter(({ start }) => start < end))
    .flatMap((phrase) => [...cutIntoLines(phrase)])
    .flatMap((line) => {
      const text = line
        .map((word) => word.text)
        .join("")
        .trim()
        .replaceAll(/\s+/gu, " ");
      return text ? [{ at: toMilliseconds(at + (line[0]?.start ?? 0)), text }] : [];
    });
