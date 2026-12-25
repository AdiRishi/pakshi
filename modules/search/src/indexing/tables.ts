import type { Migrations } from "@repo/module/runtime";

/** In the site's database, so that a change and what follows from it are saved together. */
export const siteMigrations: Migrations = [
  [
    /* The entries that the index may have wrong. One that changes again gets a higher number, so
       whoever finishes the change before doesn't cross it off. */
    `CREATE TABLE pakshi_search_waiting (
      number INTEGER PRIMARY KEY AUTOINCREMENT, collection TEXT NOT NULL, entry TEXT NOT NULL,
      UNIQUE (collection, entry)) STRICT`,
    /* What the list was last made for, when it had every entry. */
    `CREATE TABLE pakshi_search_made_for (what TEXT NOT NULL) STRICT`,
  ],
];

/**
 * The word index has a database of its own. A backup exports the site's database, and D1 can't
 * export one with virtual tables, such as those of FTS5. Nothing here has to be saved, because it
 * can always be made again from the content.
 */
export const indexMigrations: Migrations = [
  [
    `CREATE TABLE passages (
      number INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
      collection TEXT NOT NULL, entry TEXT NOT NULL, language TEXT NOT NULL,
      field TEXT NOT NULL, at REAL, title TEXT, text TEXT NOT NULL) STRICT`,
    `CREATE INDEX passages_entry ON passages (collection, entry)`,
    /* The words are separated and simplified before they come here, so SQLite only looks for the
       spaces. Without M it would also cut Hindi words at every vowel sign. */
    `CREATE VIRTUAL TABLE passage_words USING fts5(
      words, tokenize = "unicode61 remove_diacritics 0 categories 'L* N* M* Co'")`,
    `CREATE VIRTUAL TABLE passage_word_counts USING fts5vocab(passage_words, row)`,
    /* The passages that came or went, and Vectorize doesn't know it yet. */
    `CREATE TABLE unlearned (
      number INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE) STRICT`,
    /* Tells this index from another one, such as the one before a backup was restored. */
    `CREATE TABLE this_index (id TEXT NOT NULL) STRICT`,
    `INSERT INTO this_index VALUES (lower(hex(randomblob(16))))`,
  ],
];
