import type { Migrations } from "@repo/runtime";

/**
 * The word index has a database of its own. A backup exports the site's database, and D1 can't
 * export one with virtual tables, such as those of FTS5. Nothing here has to be saved, because it
 * can always be made again from the content.
 */
export const migrations: Migrations = [
  [
    `CREATE TABLE passages (
      number INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
      collection TEXT NOT NULL, entry TEXT NOT NULL, language TEXT NOT NULL,
      field TEXT NOT NULL, at REAL, text TEXT NOT NULL) STRICT`,
    `CREATE INDEX passages_entry ON passages (collection, entry)`,
    /* The words are separated and simplified before they come here, so SQLite only looks for the
       spaces. Without M it would also cut Hindi words at every vowel sign. */
    `CREATE VIRTUAL TABLE passage_words USING fts5(
      words, tokenize = "unicode61 remove_diacritics 0 categories 'L* N* M* Co'")`,
    `CREATE VIRTUAL TABLE passage_word_counts USING fts5vocab(passage_words, row)`,
    /* What the index was last made for. */
    `CREATE TABLE made_for (what TEXT NOT NULL) STRICT`,
  ],
];
