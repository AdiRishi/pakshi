import type { Migrations } from "@repo/module/runtime";

/** For an UPDATE of `pakshi_entries`. */
export const withoutPlan =
  "publish_at = NULL, publish_languages = NULL, planned = NULL, planned_by = NULL, plan_is_old = 0";

export const staysOnline = "offline_at = NULL, offline_by = NULL";

/** Pakshi's own tables of this module. `prepare` makes those of a site's collections. */
export const dataMigrations: Migrations = [
  [
    /* Where each value of a collection is kept, and when a release last asked for it. */
    `CREATE TABLE pakshi_columns (
      table_name TEXT NOT NULL, key TEXT NOT NULL,
      place TEXT NOT NULL CHECK (place IN ('column', 'more')), wanted_at INTEGER NOT NULL,
      PRIMARY KEY (table_name, key)) STRICT`,

    /* What staff work on. The draft holds the values that all languages share, and those of each. A
       list reads the summary, which has the short ones. "live" says what visitors see, "changed" in
       which languages the draft says something else, and "rewritten" in which of them it isn't only
       because of what all languages share. "lacking" says which of them show less than others, because
       the words of an item are missing there. "planned" is the draft as it was when somebody planned to
       publish it, and "plan_is_old" says that the draft has changed since. "last_step" is
       who last published it, planned that or took it offline. At "offline_at" it goes offline by
       itself. "is_staffs" says that somebody of the staff has written in the draft at any time, so the
       site's code doesn't begin with it again. At "stopped_at" it should have been published, and "publish_problem" stopped that. */
    `CREATE TABLE pakshi_entries (
      collection TEXT NOT NULL, id TEXT NOT NULL,
      draft TEXT NOT NULL, revision TEXT NOT NULL,
      summary TEXT NOT NULL, live TEXT NOT NULL DEFAULT '{}',
      changed TEXT NOT NULL DEFAULT '[]', rewritten TEXT NOT NULL DEFAULT '[]',
      lacking TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT,
      updated_by_id TEXT, is_staffs INTEGER NOT NULL DEFAULT 0, dated_at INTEGER,
      publish_at INTEGER, publish_languages TEXT, publish_problem TEXT, stopped_at INTEGER,
      review TEXT,
      planned TEXT, planned_by TEXT, plan_is_old INTEGER NOT NULL DEFAULT 0, last_step TEXT,
      deleted_at INTEGER, offline_at INTEGER, offline_by TEXT,
      PRIMARY KEY (collection, id)) STRICT`,
    `CREATE INDEX pakshi_entries_newest ON pakshi_entries (collection, updated_at, id)
      WHERE deleted_at IS NULL`,
    `CREATE INDEX pakshi_entries_updated ON pakshi_entries (updated_at) WHERE deleted_at IS NULL`,
    `CREATE INDEX pakshi_entries_stopped ON pakshi_entries (stopped_at)
      WHERE publish_problem IS NOT NULL`,
    `CREATE INDEX pakshi_entries_review ON pakshi_entries (updated_at) WHERE review IS NOT NULL`,
    `CREATE INDEX pakshi_entries_due ON pakshi_entries (publish_at) WHERE publish_at IS NOT NULL`,
    `CREATE INDEX pakshi_entries_offline ON pakshi_entries (offline_at)
      WHERE offline_at IS NOT NULL`,
    `CREATE INDEX pakshi_entries_deleted ON pakshi_entries (deleted_at)
      WHERE deleted_at IS NOT NULL`,
    /* The draft as it was each time that it was published, before somebody replaced it with an earlier
       version, and before another person or another day changed it. Only those that were published have
       a "published_at". The others have a "replaced_at" and go 30 days after it. "was_planned" says
       that it went online by itself, and "made_by" is then who planned it. */
    `CREATE TABLE pakshi_versions (
      id TEXT PRIMARY KEY, collection TEXT NOT NULL, entry TEXT NOT NULL, number INTEGER NOT NULL,
      title TEXT NOT NULL, draft TEXT NOT NULL, languages TEXT NOT NULL,
      made_at INTEGER NOT NULL, made_by TEXT, made_by_id TEXT, published_at INTEGER,
      replaced_at INTEGER,
      was_planned INTEGER NOT NULL DEFAULT 0,
      UNIQUE (collection, entry, number)) STRICT`,
    /* Every address that an entry ever had. The newest one is its address now. "key" is what the slug
       is kept under, and the language is empty for one that all languages share. */
    `CREATE TABLE pakshi_addresses (
      collection TEXT NOT NULL, key TEXT NOT NULL, language TEXT NOT NULL, slug TEXT NOT NULL,
      entry TEXT NOT NULL, since INTEGER NOT NULL,
      PRIMARY KEY (collection, key, language, slug)) STRICT`,
    `CREATE INDEX pakshi_addresses_entry ON pakshi_addresses (collection, entry)`,

    /* What staff have put into a menu, instead of what the site has there. */
    `CREATE TABLE pakshi_menus (
      name TEXT PRIMARY KEY, entries TEXT NOT NULL, revision TEXT NOT NULL,
      changed_at INTEGER NOT NULL, changed_by TEXT) STRICT`,
    /* What staff ask in a form, below the fields that the site has there. */
    `CREATE TABLE pakshi_questions (
      form TEXT PRIMARY KEY, questions TEXT NOT NULL, revision TEXT NOT NULL) STRICT`,
    /* Who hears about a form and what it says to visitors, where staff have decided that. */
    `CREATE TABLE pakshi_form_settings (
      form TEXT PRIMARY KEY, settings TEXT NOT NULL, revision TEXT NOT NULL) STRICT`,
    /* A draft that one browser sees as if it were published. The link opens it once. Both secrets
       are kept as hashes. "rows" are what the collection's table would have for the entry. */
    `CREATE TABLE pakshi_previews (
      link TEXT PRIMARY KEY, browser TEXT UNIQUE, ends_at INTEGER NOT NULL,
      collection TEXT NOT NULL, entry TEXT NOT NULL, revision TEXT NOT NULL,
      path TEXT NOT NULL, rows TEXT NOT NULL) STRICT`,

    /* These two are only used inside a batch, and are empty after it. The first says what the batch
       has changed, and whose only a visitor may name, and the second how much room the same records took before. */
    `CREATE TABLE pakshi_touched (
      collection TEXT NOT NULL, id TEXT NOT NULL,
      change TEXT NOT NULL CHECK (change IN ('saved', 'deleted')),
      fields TEXT NOT NULL DEFAULT '[]', mine TEXT) STRICT`,
    `CREATE TABLE pakshi_places_before (
      rule TEXT NOT NULL, id TEXT NOT NULL, place TEXT NOT NULL,
      starts ANY, ends ANY, amount REAL NOT NULL, PRIMARY KEY (rule, id)) STRICT`,
  ],
  [
    /* What `pakshi import` made. "source" says from what, and "saved_at" is `updated_at` of the entry
       then. An entry that is gone stays here, so that it doesn't come back with the next import. The
       last two name the run of the command that last did it. */
    `CREATE TABLE pakshi_imported (
      collection TEXT NOT NULL, entry TEXT NOT NULL,
      source TEXT NOT NULL, saved_at INTEGER NOT NULL, imported_in TEXT, published_in TEXT,
      PRIMARY KEY (collection, entry)) STRICT, WITHOUT ROWID`,
    /* Addresses without a page, and the entry or the other address that each leads to. "is_imported"
       says that an import brought it, and "is_staffs" that staff wrote it or have changed it since,
       so no import touches it. One that they deleted stays as "is_given_up", or it would come back
       with the next import. */
    `CREATE TABLE pakshi_old_paths (
      path TEXT PRIMARY KEY, collection TEXT, entry TEXT, language TEXT, goes_to TEXT,
      made_at INTEGER NOT NULL, made_by TEXT, is_imported INTEGER NOT NULL DEFAULT 0,
      is_staffs INTEGER NOT NULL DEFAULT 0, is_given_up INTEGER NOT NULL DEFAULT 0,
      CHECK ((entry IS NULL) <> (goes_to IS NULL))) STRICT, WITHOUT ROWID`,
    `CREATE INDEX pakshi_old_paths_entry ON pakshi_old_paths (collection, entry)`,
  ],
  [
    /* Also only used inside a batch: the records that it takes out for good. */
    `CREATE TABLE pakshi_erased (
      collection TEXT NOT NULL, id TEXT NOT NULL,
      PRIMARY KEY (collection, id)) STRICT, WITHOUT ROWID`,
  ],
  [
    /* For the lists of drafts, of what is published, of changes and of what is planned. */
    `CREATE INDEX pakshi_entries_drafts ON pakshi_entries (collection, live = '{}', updated_at, id)
      WHERE deleted_at IS NULL`,
    `CREATE INDEX pakshi_entries_changed ON pakshi_entries (collection, updated_at, id)
      WHERE deleted_at IS NULL AND changed <> '[]'`,
    `CREATE INDEX pakshi_entries_planned ON pakshi_entries (collection, updated_at, id)
      WHERE deleted_at IS NULL AND publish_at IS NOT NULL`,
    /* Finds who has an address in any language. */
    `CREATE INDEX pakshi_addresses_slug ON pakshi_addresses (collection, key, slug)`,
  ],
  [
    /* How many records a collection still has beyond its `retain`, and why the first one stayed. */
    `CREATE TABLE pakshi_kept_longer (
      collection TEXT PRIMARY KEY, count INTEGER NOT NULL, why TEXT NOT NULL) STRICT`,
    /* The events that the site's code sends a single time. "key" is a hash, because the site can name
       an event after a person. */
    `CREATE TABLE pakshi_events_once (key TEXT PRIMARY KEY) STRICT, WITHOUT ROWID`,
  ],
  [
    /* The records that wait until staff approve them, or that staff sent back with a note. Everybody
       reads what is approved in a table "approved_<name>" that a release makes. "words" is what waits,
       and "version" and "changed_at" are of those words, so that a counter in the record changes
       nothing here. */
    `CREATE TABLE pakshi_moderated (
      collection TEXT NOT NULL, id TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('waiting', 'sent_back')),
      since INTEGER NOT NULL, changed_at INTEGER NOT NULL,
      version TEXT NOT NULL, words TEXT NOT NULL, note TEXT,
      PRIMARY KEY (collection, id)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX pakshi_moderated_waiting ON pakshi_moderated (collection, state, since)`,
  ],
  [
    /* The person whom a row of a file about people became. They stay named here when they are gone, so
       that the next import doesn't bring them back. */
    "ALTER TABLE pakshi_imported ADD COLUMN account_id TEXT",
    /* Whom the cells of a row named, by the names of the fields. The addresses are hashed with the key
       below. */
    "ALTER TABLE pakshi_imported ADD COLUMN people TEXT",
    /* The references of an account that a row about a person has named, such as their family, as a JSON
       list of fields. If staff take somebody out of it, no import puts them back. */
    "ALTER TABLE pakshi_imported ADD COLUMN filled TEXT",
    `CREATE INDEX pakshi_imported_people ON pakshi_imported (account_id)
      WHERE account_id IS NOT NULL`,
    /* What the ID of a row is made with. Without it, whoever sees the ID of a record could test
       whether it belongs to an address. It is in every copy of the data, or the next import there would
       bring everything in again. */
    `CREATE TABLE pakshi_import_key (
      one INTEGER PRIMARY KEY CHECK (one = 1), secret TEXT NOT NULL) STRICT`,
    "INSERT INTO pakshi_import_key VALUES (1, lower(hex(randomblob(32))))",
  ],
  ["ALTER TABLE pakshi_entries ADD COLUMN folded TEXT NOT NULL DEFAULT '{}'"],
];
