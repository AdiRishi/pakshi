import type { Migrations } from "@repo/module/runtime";

export const migrations: Migrations = [
  [
    `CREATE TABLE pakshi_search_waiting (
      number INTEGER PRIMARY KEY AUTOINCREMENT, collection TEXT NOT NULL, entry TEXT NOT NULL,
      UNIQUE (collection, entry)) STRICT`,
    `CREATE TABLE pakshi_search_made_for (singleton INTEGER PRIMARY KEY CHECK(singleton = 1), what TEXT NOT NULL) STRICT`,
    `CREATE TABLE passages (
      number INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
      collection TEXT NOT NULL, entry TEXT NOT NULL, language TEXT NOT NULL,
      field TEXT NOT NULL, at REAL CHECK(at >= 0), text TEXT NOT NULL, private INTEGER NOT NULL CHECK(private IN (0,1))) STRICT`,
    `CREATE INDEX passages_entry ON passages (collection, entry, language)`,
    `CREATE INDEX passages_exact ON passages (text, language)`,
    /* Without M the tokenizer would cut Hindi words at every vowel sign. */
    `CREATE VIRTUAL TABLE passage_words USING fts5(
      words, tokenize = "unicode61 remove_diacritics 0 categories 'L* N* M* Co'")`,
    `CREATE VIRTUAL TABLE passage_word_counts USING fts5vocab(passage_words, row)`,
    /* Deletion work and Cloudflare's item ID outlive the source passage. */
    `CREATE TABLE search_changes (
      number INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE) STRICT`,
    `CREATE TABLE search_items (
      id TEXT PRIMARY KEY, item TEXT NOT NULL, observed TEXT) STRICT`,
  ],
  [
    `ALTER TABLE passages ADD COLUMN indexing TEXT NOT NULL DEFAULT 'both'
      CHECK(indexing IN ('fullText', 'semantic', 'both'))`,
    `CREATE VIEW semantic_passages AS SELECT * FROM passages WHERE private = 0 AND indexing <> 'fullText'`,
  ],
];

export const indexTables = [
  "pakshi_search_waiting",
  "pakshi_search_made_for",
  "passages",
  "passage_words",
  "search_changes",
  "search_items",
];
