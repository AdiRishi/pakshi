import type { Migrations } from "@repo/module/runtime";

export const migrations: Migrations = [
  [
    // Removed issuers can still owe credit notes for their invoices.
    `CREATE TABLE invoices_issuers (
      id TEXT PRIMARY KEY, legal_name TEXT NOT NULL, legal_form TEXT NOT NULL, place TEXT NOT NULL,
      tax_number_name TEXT NOT NULL, tax_number TEXT NOT NULL, other_numbers TEXT NOT NULL,
      footer TEXT NOT NULL, time_zone TEXT NOT NULL, year_starts INTEGER NOT NULL,
      invoice_format TEXT NOT NULL, credit_format TEXT NOT NULL,
      width INTEGER NOT NULL, keeps_for INTEGER NOT NULL,
      is_main INTEGER NOT NULL, is_removed INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE UNIQUE INDEX invoices_issuers_main ON invoices_issuers (is_main) WHERE is_main = 1`,

    `CREATE TABLE invoices_collects (
      issuer_id TEXT NOT NULL REFERENCES invoices_issuers (id) ON DELETE CASCADE,
      place TEXT NOT NULL, rates_country TEXT NOT NULL, rates_region TEXT NOT NULL,
      goods_up_to INTEGER, tax_number TEXT,
      PRIMARY KEY (issuer_id, place)) STRICT, WITHOUT ROWID`,

    // A tax year in the prefix starts a new number series each year.
    `CREATE TABLE invoices_series (
      issuer_id TEXT NOT NULL, kind TEXT NOT NULL, prefix TEXT NOT NULL, next INTEGER NOT NULL,
      PRIMARY KEY (issuer_id, kind, prefix)) STRICT, WITHOUT ROWID`,

    `CREATE TABLE invoices_documents (
      id TEXT PRIMARY KEY, once TEXT NOT NULL UNIQUE, secret TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL CHECK (kind IN ('invoice', 'credit_note')),
      issuer_id TEXT NOT NULL, prefix TEXT NOT NULL, count INTEGER NOT NULL,
      number TEXT NOT NULL UNIQUE, source TEXT NOT NULL, source_id TEXT NOT NULL,
      issued_at INTEGER NOT NULL, issued_on TEXT NOT NULL, keep_until TEXT NOT NULL,
      issuer_name TEXT NOT NULL, buyer_name TEXT NOT NULL,
      currency TEXT NOT NULL, net INTEGER NOT NULL, gross INTEGER NOT NULL,
      content TEXT NOT NULL,
      is_late INTEGER NOT NULL, registering INTEGER NOT NULL, registration TEXT,
      copy_bytes INTEGER, pdf_bytes INTEGER,
      UNIQUE (issuer_id, kind, prefix, count)) STRICT`,
    `CREATE TRIGGER invoices_documents_stay BEFORE UPDATE OF id, once, secret, kind, issuer_id,
      prefix, count, number, source, source_id, issued_at, issued_on, keep_until, issuer_name,
      buyer_name, currency, net, gross, content ON invoices_documents
      BEGIN SELECT RAISE(ABORT, 'An issued document never changes.'); END`,
    `CREATE INDEX invoices_documents_source ON invoices_documents (source, source_id, issued_at)`,
    `CREATE INDEX invoices_documents_newest ON invoices_documents (issued_at, id)`,
    `CREATE INDEX invoices_documents_day ON invoices_documents (issued_on)`,
    `CREATE INDEX invoices_documents_names ON invoices_documents (number, buyer_name)`,
    `CREATE INDEX invoices_documents_keep ON invoices_documents (keep_until)`,
    `CREATE INDEX invoices_documents_unfinished ON invoices_documents (issued_at)
      WHERE copy_bytes IS NULL OR pdf_bytes IS NULL`,

    `CREATE TABLE invoices_lines (
      document_id TEXT NOT NULL REFERENCES invoices_documents (id) ON DELETE CASCADE,
      source TEXT NOT NULL, quantity INTEGER NOT NULL, net INTEGER NOT NULL, gross INTEGER NOT NULL,
      PRIMARY KEY (document_id, source)) STRICT, WITHOUT ROWID`,

    `CREATE TABLE invoices_owed (
      number INTEGER PRIMARY KEY, once TEXT NOT NULL UNIQUE, asked TEXT NOT NULL,
      asked_at INTEGER NOT NULL) STRICT`,

    `CREATE TABLE invoices_downloads (
      secret TEXT PRIMARY KEY, ids TEXT NOT NULL, language TEXT NOT NULL, until INTEGER NOT NULL)
      STRICT, WITHOUT ROWID`,

    `CREATE TABLE invoices_read_back (restore_id TEXT PRIMARY KEY, asks INTEGER NOT NULL)
      STRICT, WITHOUT ROWID`,

    // A new bucket may be missing documents issued after the backup.
    `CREATE TABLE invoices_bucket (name TEXT NOT NULL) STRICT`,

    `CREATE TABLE invoices_expired (key TEXT PRIMARY KEY, remove_at INTEGER NOT NULL) STRICT`,
  ],
];
