import type { Words } from "@repo/module/runtime";

/** Where a piece of a recording starts. */
export interface Place {
  /** In seconds. */
  readonly at: number;
  /** The same place in the file, for an MP3. Only reading all of it would tell that from the time. */
  readonly byte: number;
  /** How much of the recording is before it, from 0 to 1. */
  readonly share: number;
}

/** A minute or so of a recording, as a file of its own that the model can read. */
export interface Piece {
  /** The parts of that file. They aren't joined, because that would need the memory twice. */
  readonly sound: readonly Uint8Array<ArrayBuffer>[];
  readonly type: string;
  /** 0 if nothing is left. A file that isn't cut has a guess. */
  readonly seconds: number;
  /** Nothing comes after it. */
  readonly isLast: boolean;
  /** How long the picture of a film runs before the sound starts. */
  readonly delay: number;
  /** Why Pakshi couldn't cut the file. All of it is then in this piece. */
  readonly uncut: Words | null;
  /** The place that is so many seconds after the start of the piece. */
  readonly placeAt: (seconds: number) => Place;
}

/** What stops Pakshi from cutting a good file, for staff. */
export interface Uncut {
  readonly uncut: Words;
}

/** It holds 90 seconds of WAV as phones and simple recorders write it. A better one gets shorter pieces. */
export const mostPieceBytes = 8 * 1024 * 1024;

/** Subtitles have no room for a longer recording, and a damaged file can claim any length. */
export const aDay = 24 * 60 * 60;
