/** Saved values that another release doesn't use. */
export interface UnusedValues {
  /** A collection, or a field in it, such as "courses.price". */
  readonly place: string;
  /** How many entries, records or accounts have one. */
  readonly entries: number;
  /** Saving the enclosing field can overwrite these values before cleanup. */
  readonly isInside: boolean;
}

/** What a release would leave behind if it went online now. */
export interface LeftBehind {
  readonly values: readonly UnusedValues[];
  /** What else somebody should know before that, each as a sentence. */
  readonly remarks: readonly string[];
  /** End of the rollback window in milliseconds. Cleanup also waits for all releases that use each value to expire. */
  readonly keptUntil: number;
}
