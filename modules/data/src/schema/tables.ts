import { identifier, literal, textIndex } from "@repo/fields";
import type { Migrations } from "@repo/module/runtime";

/** For an UPDATE of `pakshi_entries`. */
export const withoutPlan = "plan = NULL, planned = NULL, plan_is_old = 0";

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
      draft TEXT NOT NULL, revision TEXT NOT NULL, draft_revision TEXT NOT NULL, last_version INTEGER NOT NULL DEFAULT 0,
      summary TEXT NOT NULL, live TEXT NOT NULL DEFAULT '{}',
      changed TEXT NOT NULL DEFAULT '[]', rewritten TEXT NOT NULL DEFAULT '[]',
      lacking TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT,
      updated_by_id TEXT, is_staffs INTEGER NOT NULL DEFAULT 0, dated_at INTEGER,
      plan TEXT, publish_problem TEXT, stopped_at INTEGER,
      review TEXT,
      planned TEXT CHECK ((planned IS NULL) = (plan IS NULL)), plan_is_old INTEGER NOT NULL DEFAULT 0, last_step TEXT,
      deleted_at INTEGER, offline_at INTEGER, offline_by TEXT, folded TEXT NOT NULL DEFAULT '{}',
      PRIMARY KEY (collection, id)) STRICT`,
    `CREATE INDEX pakshi_entries_newest ON pakshi_entries (collection, updated_at, id)
      WHERE deleted_at IS NULL`,
    `CREATE INDEX pakshi_entries_updated ON pakshi_entries (updated_at) WHERE deleted_at IS NULL`,
    `CREATE INDEX pakshi_entries_stopped ON pakshi_entries (stopped_at)
      WHERE publish_problem IS NOT NULL`,
    `CREATE INDEX pakshi_entries_review ON pakshi_entries (updated_at) WHERE review IS NOT NULL`,
    `CREATE INDEX pakshi_entries_due ON pakshi_entries (plan ->> 'at') WHERE plan IS NOT NULL`,
    `CREATE INDEX pakshi_entries_offline ON pakshi_entries (offline_at)
      WHERE offline_at IS NOT NULL`,
    `CREATE INDEX pakshi_entries_deleted ON pakshi_entries (deleted_at)
      WHERE deleted_at IS NOT NULL`,
    /* For the lists of drafts, of what is published, of changes and of what is planned. */
    `CREATE INDEX pakshi_entries_drafts ON pakshi_entries (collection, live = '{}', updated_at, id)
      WHERE deleted_at IS NULL`,
    `CREATE INDEX pakshi_entries_changed ON pakshi_entries (collection, updated_at, id)
      WHERE deleted_at IS NULL AND changed <> '[]'`,
    `CREATE INDEX pakshi_entries_planned ON pakshi_entries (collection, updated_at, id)
      WHERE deleted_at IS NULL AND plan IS NOT NULL`,
    ...textIndex("pakshi_entries"),

    /* The draft as it was each time that it was published, before somebody replaced it with an earlier
       version, and before another person or another day changed it. Only those that were published have
       a "published_at". The others have a "replaced_at" and go 30 days after it. "scheduled" records
       when it was due to go online, and "made_by" is then who planned it. */
    `CREATE TABLE pakshi_versions (
      id TEXT PRIMARY KEY, collection TEXT NOT NULL, entry TEXT NOT NULL, number INTEGER NOT NULL,
      title TEXT NOT NULL, draft TEXT NOT NULL, languages TEXT NOT NULL,
      made_at INTEGER NOT NULL, made_by TEXT, made_by_id TEXT, published_at INTEGER,
      replaced_at INTEGER,
      revision TEXT NOT NULL, scheduled TEXT,
      UNIQUE (collection, entry, number)) STRICT`,
    /* Every address that an entry ever had. The newest one is its address now. "key" is what the slug
       is kept under, and the language is empty for one that all languages share. */
    `CREATE TABLE pakshi_addresses (
      collection TEXT NOT NULL, key TEXT NOT NULL, language TEXT NOT NULL, slug TEXT NOT NULL,
      entry TEXT NOT NULL, since INTEGER NOT NULL,
      PRIMARY KEY (collection, key, language, slug)) STRICT`,
    `CREATE INDEX pakshi_addresses_entry ON pakshi_addresses (collection, entry)`,
    /* Finds who has an address in any language. */
    `CREATE INDEX pakshi_addresses_slug ON pakshi_addresses (collection, key, slug)`,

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

    /* One candidate at a time. Each step checks one table, sometimes in just one language. */
    `CREATE TABLE pakshi_shape_check (
      one INTEGER PRIMARY KEY CHECK (one = 1), token TEXT NOT NULL, signature TEXT NOT NULL,
      step INTEGER NOT NULL, cursor TEXT) STRICT`,
    `CREATE TABLE pakshi_shape_watches (
      source TEXT NOT NULL, step INTEGER NOT NULL,
      PRIMARY KEY (source, step)) STRICT, WITHOUT ROWID`,
    `CREATE TABLE pakshi_shape_changes (
      step INTEGER NOT NULL, id TEXT NOT NULL, cursor TEXT,
      PRIMARY KEY (step, id)) STRICT, WITHOUT ROWID`,

    `CREATE TABLE pakshi_touched (
      collection TEXT NOT NULL, id TEXT NOT NULL,
      change TEXT NOT NULL CHECK (change IN ('saved', 'deleted')),
      fields TEXT NOT NULL DEFAULT '[]', mine TEXT) STRICT`,

    /* Keep the marker after deletion so the next import cannot recreate the entry.
       People imports track the account and the references they filled instead of a revision.
       "people" holds hashes of the addresses named by each field of a record. */
    `CREATE TABLE pakshi_imported (
      collection TEXT NOT NULL, entry TEXT NOT NULL, source TEXT NOT NULL,
      saved_revision TEXT, account_id TEXT, people TEXT, filled TEXT,
      imported_in TEXT, published_in TEXT,
      CHECK ((saved_revision IS NULL) <> (account_id IS NULL)),
      PRIMARY KEY (collection, entry)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX pakshi_imported_people ON pakshi_imported (account_id)
      WHERE account_id IS NOT NULL`,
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

    /* Also only used inside a batch: the records that it takes out for good. */
    `CREATE TABLE pakshi_erased (
      collection TEXT NOT NULL, id TEXT NOT NULL,
      PRIMARY KEY (collection, id)) STRICT, WITHOUT ROWID`,

    /* How many records a collection still has beyond its `retain`, and why the first one stayed. */
    `CREATE TABLE pakshi_kept_longer (
      collection TEXT PRIMARY KEY, count INTEGER NOT NULL, why TEXT NOT NULL) STRICT`,
    /* The events that the site's code sends a single time. "key" is a hash, because the site can name
       an event after a person. */
    `CREATE TABLE pakshi_events_once (key TEXT PRIMARY KEY) STRICT, WITHOUT ROWID`,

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

    ...shapeTriggers("pakshi_moderated"),
    ...shapeTriggers("pakshi_entries"),

    /* What the ID of a row is made with. Without it, whoever sees the ID of a record could test
       whether it belongs to an address. It is in every copy of the data, or the next import there would
       bring everything in again. */
    `CREATE TABLE pakshi_import_key (
      one INTEGER PRIMARY KEY CHECK (one = 1), secret TEXT NOT NULL) STRICT`,
    "INSERT INTO pakshi_import_key VALUES (1, lower(hex(randomblob(32))))",
  ],
  [
    /* A reference uses its stored key. The directory itself uses its primary key, id. */
    `CREATE TABLE pakshi_scope_membership (
      collection TEXT NOT NULL, key TEXT NOT NULL, revision TEXT NOT NULL,
      review_revision TEXT NOT NULL, wanted_at INTEGER NOT NULL,
      PRIMARY KEY (collection, key)) STRICT, WITHOUT ROWID`,
  ],
  [
    /* The entry and the revision that somebody duplicated. It proves that the copy was made, also when
       the answer got lost and somebody has changed the copy since. */
    `ALTER TABLE pakshi_entries ADD COLUMN copied_from TEXT`,
  ],
];

/** A watch names the page to revisit, or -1 for the target of a reference. */
export function shapeTriggers(table: string) {
  return ["INSERT", "UPDATE", "DELETE"].map((event) => {
    const row = event === "DELETE" ? "OLD" : "NEW";
    const source =
      table === "pakshi_entries"
        ? `'entry:' || ${row}.collection`
        : table === "pakshi_moderated"
          ? `'moderated:' || ${row}.collection`
          : literal(table);
    const watches = `FROM pakshi_shape_watches WHERE source = ${source}`;
    const changed =
      event === "DELETE"
        ? "1"
        : event === "INSERT"
          ? "0"
          : table === "pakshi_entries"
            ? "OLD.deleted_at IS NOT NEW.deleted_at"
            : table.startsWith("records_")
              ? "(OLD.deleted_at IS NOT NEW.deleted_at OR OLD.held_until IS NOT NEW.held_until)"
              : "0";
    return `CREATE TRIGGER ${identifier(`pakshi_shape_${table}_${event}`)} AFTER ${event} ON ${identifier(table)}
      WHEN EXISTS (SELECT 1 ${watches})
      BEGIN
        DELETE FROM pakshi_shape_check WHERE ${changed} AND EXISTS (SELECT 1 ${watches} AND step = -1);
        INSERT INTO pakshi_shape_changes (step, id)
          SELECT step, ${row}.id ${watches} AND step >= 0 AND EXISTS (SELECT 1 FROM pakshi_shape_check)
          ON CONFLICT DO UPDATE SET cursor = NULL;
      END`;
  });
}
