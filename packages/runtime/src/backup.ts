import type { Module } from "./module.ts";

/**
 * What a module says about copying its tables. In the statements, `$moment` stands for the time that
 * the copy shows, in milliseconds.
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
  /** Statements for another site, whose PAKSHI_KEY is a new one. It can't open what the old one locked. */
  readonly withoutKey?: readonly string[];
}

export interface AllBackupRules {
  readonly without: readonly string[];
  readonly files: readonly string[];
  readonly afterwards: readonly string[];
  readonly withoutKey: readonly string[];
}

export const allBackupRules = <Services>(modules: readonly Module<Services>[]): AllBackupRules => {
  const rules = modules.flatMap(({ backup }) => backup ?? []);
  return {
    without: rules.flatMap(({ without = [] }) => without),
    files: rules.flatMap(({ files }) => files ?? []),
    afterwards: rules.flatMap(({ afterwards = [] }) => afterwards),
    withoutKey: rules.flatMap(({ withoutKey = [] }) => withoutKey),
  };
};
