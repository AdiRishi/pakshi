import type { Answers, Channel, Question, UploadInput } from "@repo/forms-contract";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

const questions = text("questions", { mode: "json" }).$type<readonly Question[]>().notNull();

export const revisions = sqliteTable("forms_revisions", {
  form: text("form").notNull(),
  revision: integer("revision").notNull(),
  questions,
});

export const drafts = sqliteTable("forms_drafts", {
  form: text("form").primaryKey(),
  version: integer("version").notNull(),
  questions,
});

export const submissions = sqliteTable("forms_submissions", {
  receipt: text("receipt").primaryKey(),
  form: text("form").notNull(),
  revision: integer("revision").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  guest: text("guest_id").notNull(),
  answers: text("answers", { mode: "json" }).$type<Answers>().notNull(),
  submittedAt: integer("submitted_at").notNull(),
  locale: text("locale"),
  read: integer("read", { mode: "boolean" }).notNull(),
  archived: integer("archived", { mode: "boolean" }).notNull(),
});

/** The outcome staff see. The queue decides when to try again. */
export const deliveries = sqliteTable("forms_deliveries", {
  receipt: text("receipt").notNull(),
  channel: text("channel").$type<Channel>().notNull(),
  status: text("status", { enum: ["pending", "failed", "sent"] }).notNull(),
  attempts: integer("attempts").notNull(),
  error: text("error"),
  /** The job the queue gave up on, which `resend` runs again. */
  failedJob: text("failed_job"),
});

export const retention = sqliteTable("forms_retention", {
  form: text("form").primaryKey(),
  days: integer("days").$type<30 | 90 | 365>().notNull(),
});

/** What is left of a deleted submission, so the visitor's retry still gets its receipt. */
export const tombstones = sqliteTable("forms_tombstones", {
  receipt: text("receipt").primaryKey(),
  form: text("form").notNull(),
  keyHash: text("key_hash").notNull(),
  guest: text("guest_id").notNull(),
  answersMac: text("answers_mac").notNull(),
  submittedAt: integer("submitted_at").notNull(),
});

export const uploads = sqliteTable("forms_uploads", {
  id: text("id").primaryKey(),
  form: text("form").notNull(),
  revision: integer("revision").notNull(),
  question: text("question").notNull(),
  guest: text("guest_id").notNull(),
  filename: text("filename").notNull(),
  type: text("type").$type<UploadInput["type"]>().notNull(),
  size: integer("size").notNull(),
  expiresAt: integer("expires_at").notNull(),
  status: text("status", { enum: ["receiving", "writing", "ready", "discarding"] }).notNull(),
  receipt: text("receipt"),
});

export const migrations = [
  [
    `CREATE TABLE forms_revisions (
      form TEXT NOT NULL, revision INTEGER NOT NULL, questions TEXT NOT NULL,
      PRIMARY KEY (form, revision)
    ) STRICT`,
    `CREATE TABLE forms_drafts (
      form TEXT PRIMARY KEY, version INTEGER NOT NULL, questions TEXT NOT NULL
    ) STRICT`,
    `CREATE TABLE forms_submissions (
      receipt TEXT PRIMARY KEY, form TEXT NOT NULL, revision INTEGER NOT NULL,
      idempotency_key TEXT NOT NULL, guest_id TEXT NOT NULL, answers TEXT NOT NULL,
      submitted_at INTEGER NOT NULL, locale TEXT,
      read INTEGER NOT NULL CHECK (read IN (0, 1)),
      archived INTEGER NOT NULL CHECK (archived IN (0, 1)),
      UNIQUE (form, idempotency_key),
      FOREIGN KEY (form, revision) REFERENCES forms_revisions (form, revision)
    ) STRICT`,
    "CREATE INDEX forms_recent ON forms_submissions (submitted_at DESC, receipt DESC)",
    "CREATE INDEX forms_by_form ON forms_submissions (form, submitted_at DESC, receipt DESC)",
    "CREATE INDEX forms_unread ON forms_submissions (read) WHERE read = 0 AND archived = 0",
    `CREATE TABLE forms_deliveries (
      receipt TEXT NOT NULL REFERENCES forms_submissions (receipt),
      channel TEXT NOT NULL CHECK (channel IN ('notification', 'webhook')),
      status TEXT NOT NULL CHECK (status IN ('pending', 'failed', 'sent')),
      attempts INTEGER NOT NULL, error TEXT, failed_job TEXT,
      PRIMARY KEY (receipt, channel)
    ) STRICT`,
    `CREATE INDEX forms_undelivered ON forms_deliveries (channel) WHERE status = 'failed'`,
    `CREATE TABLE forms_retention (
      form TEXT PRIMARY KEY, days INTEGER NOT NULL CHECK (days IN (30, 90, 365))
    ) STRICT`,
    `CREATE TABLE forms_tombstones (
      receipt TEXT PRIMARY KEY, form TEXT NOT NULL, key_hash TEXT NOT NULL,
      guest_id TEXT NOT NULL, answers_mac TEXT NOT NULL, submitted_at INTEGER NOT NULL,
      UNIQUE (form, key_hash)
    ) STRICT`,
    `CREATE TABLE forms_uploads (
      id TEXT PRIMARY KEY, form TEXT NOT NULL, revision INTEGER NOT NULL, question TEXT NOT NULL,
      guest_id TEXT NOT NULL, filename TEXT NOT NULL, type TEXT NOT NULL,
      size INTEGER NOT NULL CHECK (size BETWEEN 1 AND 8388608), expires_at INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('receiving', 'writing', 'ready', 'discarding')),
      receipt TEXT REFERENCES forms_submissions (receipt),
      UNIQUE (receipt, question),
      FOREIGN KEY (form, revision) REFERENCES forms_revisions (form, revision),
      CHECK (receipt IS NULL OR status = 'ready')
    ) STRICT`,
    `CREATE INDEX forms_pending_uploads
      ON forms_uploads (expires_at, guest_id, size) WHERE receipt IS NULL`,
  ],
] as const;
