import type { D1Database } from "@cloudflare/workers-types";
import type { InboxItem, InboxQuery } from "@repo/forms-contract";

export const pageSize = 25;
const staffAnswers = `json_patch(s.answers, (SELECT json_group_object(question, filename)
  FROM forms_uploads WHERE receipt = s.receipt))`;
const columns = `s.form, s.receipt, s.revision, s.locale, ${staffAnswers} AS answers, s.submitted_at AS submittedAt`;
const state = "coalesce(i.read, 0) AS read, coalesce(i.archived, 0) AS archived";
const fromInbox = "FROM forms_submissions s LEFT JOIN forms_inbox i USING (receipt)";

const withQuestions = "JOIN forms_revisions r USING (form, revision)";

export const list = `SELECT ${columns}, r.questions FROM forms_submissions s ${withQuestions}
  ORDER BY s.submitted_at DESC, s.rowid DESC`;

export const detail = `SELECT ${columns}, r.questions, ${state},
  (SELECT json_group_object(question, json_object('filename', filename, 'type', type, 'size', size))
   FROM forms_uploads WHERE receipt = s.receipt) AS attachments
  ${fromInbox} ${withQuestions}
  WHERE s.receipt = ?`;

export const unread = `SELECT (SELECT count(*) FROM forms_submissions) -
    (SELECT count(*) FROM forms_inbox WHERE read = 1 OR archived = 1) AS unread`;

export const mark = `INSERT INTO forms_inbox (receipt, read, archived)
  SELECT receipt, coalesce(?1, 0), coalesce(?2, 0)
  FROM forms_submissions WHERE receipt = ?3
  ON CONFLICT (receipt) DO UPDATE SET
    read = coalesce(?1, read), archived = coalesce(?2, archived)`;

export type Position = Pick<InboxItem, "submittedAt" | "receipt">;

export function page(
  db: Pick<D1Database, "prepare">,
  { status = "active", q, form, cursor }: InboxQuery,
  range?: { revision: number; before: Position | undefined },
) {
  const conditions: string[] = [];
  const params: (string | number)[] = [];
  if (status === "archived") conditions.push("i.archived = 1");
  else if (status !== "all") conditions.push("coalesce(i.archived, 0) = 0");
  if (status === "unread") conditions.push("coalesce(i.read, 0) = 0");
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
    .prepare(`SELECT ${columns}, ${state} ${fromInbox} ${where}
    ORDER BY s.submitted_at DESC, s.receipt DESC LIMIT ${range ? pageSize : pageSize + 1}`)
    .bind(...params);
}
