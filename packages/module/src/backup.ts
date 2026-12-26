/** The time that a copy shows, in milliseconds, for the statements in `afterwards`. */
export const timeOfCopy = "(SELECT taken_at FROM pakshi_restores ORDER BY rowid DESC LIMIT 1)";

/**
 * What a module says about copying its tables. It is SQL, because the command changes the copy on the
 * computer of whoever makes it, and only this version of the Runtime knows its own tables.
 */
export interface BackupRules {
  /**
   * Tables whose rows stay out, because they can be made again or nobody else may have them. A site
   * that goes back to an older state forgets them too.
   */
  readonly without?: readonly string[];
  /** Finds the files in the bucket that the rows need, with their `key` and `bytes`. */
  readonly files?: string;
  /** Statements that make an older state right again, such as for work that has been done since. */
  readonly afterwards?: readonly string[];
  /** Statements for another site, whose key is a new one. It can't open what the old one locked. */
  readonly withoutKey?: readonly string[];
}
