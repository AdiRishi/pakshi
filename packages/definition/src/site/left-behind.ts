/** Saved values that another release doesn't use. */
export interface UnusedValues {
  /** A collection, or a field in it, such as "courses.price". */
  readonly place: string;
  /** How many entries, records or accounts have one. */
  readonly entries: number;
  /** They are in a list or a text, and stay there until somebody saves it again. */
  readonly isInside: boolean;
}

/** What a release would leave behind if it went online now. */
export interface LeftBehind {
  readonly values: readonly UnusedValues[];
  /** What else somebody should know before that, each as a sentence. */
  readonly remarks: readonly string[];
  /** In milliseconds. Pakshi keeps them until then. */
  readonly keptUntil: number;
}
