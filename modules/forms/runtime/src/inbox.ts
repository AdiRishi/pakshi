import type { D1Database } from "@cloudflare/workers-types";
import type { InboxItem, InboxQuery } from "@repo/forms-contract";

export const pageSize = 25;
const activeUnread = "read = 0 AND archived = 0";

export const schema = [
  `CREATE TABLE IF NOT EXISTS forms_inbox (
    receipt TEXT PRIMARY KEY REFERENCES forms_submissions(receipt),
    read INTEGER NOT NULL CHECK (read IN (0, 1)),
    archived INTEGER NOT NULL CHECK (archived IN (0, 1))
  ) STRICT`,
  // Older Runtimes only wrote staff marks. Run the backfill and install the trigger
  // together. CROSS JOIN skips the submissions scan on later initializations.
  `INSERT OR IGNORE INTO forms_inbox (receipt, read, archived)
    SELECT receipt, 0, 0 FROM (
      SELECT 1 WHERE NOT EXISTS (
        SELECT 1 FROM sqlite_schema WHERE type = 'trigger' AND name = 'forms_add_to_inbox'
      )
    ) CROSS JOIN forms_submissions`,
  `CREATE TRIGGER IF NOT EXISTS forms_add_to_inbox AFTER INSERT ON forms_submissions
    BEGIN INSERT INTO forms_inbox (receipt, read, archived) VALUES (NEW.receipt, 0, 0); END`,
  `CREATE INDEX IF NOT EXISTS forms_unread ON forms_inbox(read) WHERE ${activeUnread}`,
];

const staffAnswers = `json_patch(s.answers, (SELECT json_group_object(question, filename)
  FROM forms_uploads WHERE receipt = s.receipt))`;
const columns = `s.form, s.receipt, s.revision, s.locale, ${staffAnswers} AS answers, s.submitted_at AS submittedAt`;
// Start each page in submission order. Starting at the unread index sorts every unread request.
const fromInbox = "FROM forms_submissions s CROSS JOIN forms_inbox i USING (receipt)";

const withQuestions = "JOIN forms_revisions r USING (form, revision)";

export const list = `SELECT ${columns}, r.questions FROM forms_submissions s ${withQuestions}
  ORDER BY s.submitted_at DESC, s.rowid DESC`;

export const detail = `SELECT ${columns}, r.questions, i.read, i.archived,
  (SELECT json_group_object(question, json_object('filename', filename, 'type', type, 'size', size))
   FROM forms_uploads WHERE receipt = s.receipt) AS attachments
  ${fromInbox} ${withQuestions}
  WHERE s.receipt = ?`;

export const unread = `SELECT count(*) AS unread FROM forms_inbox WHERE ${activeUnread}`;

export const mark = `UPDATE forms_inbox SET read = coalesce(?, read), archived = coalesce(?, archived)
  WHERE receipt = ?`;

export type Position = Pick<InboxItem, "submittedAt" | "receipt">;

export function page(
  db: Pick<D1Database, "prepare">,
  { status = "active", q, form, cursor }: InboxQuery,
  range?: { revision: number; before: Position | undefined },
) {
  const conditions: string[] = [];
  const params: (string | number)[] = [];
  if (status === "unread") conditions.push(activeUnread);
  else if (status === "archived") conditions.push("i.archived = 1");
  else if (status === "active") conditions.push("i.archived = 0");
  if (form) {
    conditions.push("s.form = ?");
    params.push(form);
  }
  if (range) {
    conditions.push("s.revision <= ?");
    params.push(range.revision);
    if (range.before) {
      conditions.push("(s.submitted_at, s.receipt) < (?, ?)");
      params.push(range.before.submittedAt, range.before.receipt);
    }
  } else if (cursor) {
    conditions.push(`(s.submitted_at, s.receipt) <
      (SELECT submitted_at, receipt FROM forms_submissions WHERE receipt = ?
       UNION ALL SELECT submitted_at, receipt FROM forms_tombstones WHERE receipt = ?)`);
    params.push(cursor, cursor);
  }
  const search = q?.trim();
  if (search) {
    conditions.push(`(instr(lower(s.receipt), lower(?)) OR instr(lower(s.form), lower(?))
      OR EXISTS (SELECT 1 FROM json_each(${staffAnswers}) WHERE instr(lower(value), lower(?))))`);
    params.push(search, search, search);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  return db
    .prepare(`SELECT ${columns}, i.read, i.archived ${fromInbox} ${where}
    ORDER BY s.submitted_at DESC, s.receipt DESC LIMIT ${range ? pageSize : pageSize + 1}`)
    .bind(...params);
}
