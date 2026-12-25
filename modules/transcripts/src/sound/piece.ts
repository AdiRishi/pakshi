/** Where a piece of a recording starts. */
export interface Place {
  /** In seconds. */
  readonly at: number;
  /** The same place in the file, for an MP3. Only reading all of it would tell that from the time. */
  readonly byte: number;
  /** How much of the recording is before it, from 0 to 1. */
  readonly share: number;
}

/** A few minutes of a recording, as a file of its own that the model can read. */
export interface Piece {
  readonly sound: Uint8Array<ArrayBuffer>;
  readonly type: string;
  readonly seconds: number;
  /** Nothing comes after it. */
  readonly isLast: boolean;
  /** The place that is so many seconds after the start of the piece. */
  readonly placeAt: (seconds: number) => Place;
}

/** All of a piece is in memory. It is enough for the best WAV that a recorder makes. */
export const mostPieceBytes = 24 * 1024 * 1024;
