import type { Migrations } from "@repo/module/runtime";

/** Amounts are whole smallest units of the document's currency. */
export const migrations: Migrations = [
  [
    /* Who issues documents, as staff keep it. The formats make a number, with "{year}" for the tax
       year, which begins in the month `year_starts`. */
    `CREATE TABLE invoices_issuers (
      id TEXT PRIMARY KEY, legal_name TEXT NOT NULL, place TEXT NOT NULL,
      tax_number_name TEXT NOT NULL, tax_number TEXT NOT NULL, other_numbers TEXT NOT NULL,
      footer TEXT NOT NULL, year_starts INTEGER NOT NULL, invoice_format TEXT NOT NULL,
      credit_format TEXT NOT NULL, width INTEGER NOT NULL, keeps_for INTEGER NOT NULL,
      is_main INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE UNIQUE INDEX invoices_issuers_main ON invoices_issuers (is_main) WHERE is_main = 1`,
    /* Where an issuer collects tax: a country, or one region as in "US-WA". */
    `CREATE TABLE invoices_collects (
      issuer_id TEXT NOT NULL REFERENCES invoices_issuers (id) ON DELETE CASCADE,
      place TEXT NOT NULL, rates_country TEXT NOT NULL, rates_region TEXT NOT NULL,
      goods_up_to INTEGER, tax_number TEXT,
      PRIMARY KEY (issuer_id, place)) STRICT, WITHOUT ROWID`,
    /* The numbers of one kind of document of one issuer. The tax year is in the prefix, so a new year
       begins a new series. `next` only goes up, by one, in the transaction that issues the document. */
    `CREATE TABLE invoices_series (
      issuer_id TEXT NOT NULL, kind TEXT NOT NULL, prefix TEXT NOT NULL, next INTEGER NOT NULL,
      PRIMARY KEY (issuer_id, kind, prefix)) STRICT, WITHOUT ROWID`,
    /* `content` is all that is known about a document since it was issued, and the columns up to it
       are copies for lists and rules. The others say what happened to it: `registering` is 1 while the
       buyer has to wait for an authority, and the bytes are those of the files in the bucket. */
    `CREATE TABLE invoices_documents (
      id TEXT PRIMARY KEY, once TEXT NOT NULL UNIQUE, secret TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL CHECK (kind IN ('invoice', 'credit_note')),
      issuer_id TEXT NOT NULL, prefix TEXT NOT NULL, count INTEGER NOT NULL, number TEXT NOT NULL,
      source TEXT NOT NULL, source_id TEXT NOT NULL,
      issued_at INTEGER NOT NULL, issued_on TEXT NOT NULL, keep_until TEXT NOT NULL,
      issuer_name TEXT NOT NULL, buyer_name TEXT NOT NULL,
      currency TEXT NOT NULL, net INTEGER NOT NULL, gross INTEGER NOT NULL,
      content TEXT NOT NULL,
      registering INTEGER NOT NULL, registration TEXT, copy_bytes INTEGER, pdf_bytes INTEGER,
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
    /* What each document says about a line, so that nobody gets more back than an invoice says. */
    `CREATE TABLE invoices_lines (
      document_id TEXT NOT NULL REFERENCES invoices_documents (id) ON DELETE CASCADE,
      source TEXT NOT NULL, quantity INTEGER NOT NULL, net INTEGER NOT NULL, gross INTEGER NOT NULL,
      PRIMARY KEY (document_id, source)) STRICT, WITHOUT ROWID`,
    /* What waits for its number: nobody has said yet who issues, or the copies in the bucket have to
       be read back first. */
    `CREATE TABLE invoices_owed (
      number INTEGER PRIMARY KEY, once TEXT NOT NULL UNIQUE, asked TEXT NOT NULL,
      asked_at INTEGER NOT NULL) STRICT`,
    /* What somebody in Studio chose to download. The address works for an hour. */
    `CREATE TABLE invoices_downloads (
      secret TEXT PRIMARY KEY, ids TEXT NOT NULL, until INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
    /* Each time that the database went back and the copies were read since. */
    `CREATE TABLE invoices_read_back (restore_id TEXT PRIMARY KEY) STRICT, WITHOUT ROWID`,
  ],
];
