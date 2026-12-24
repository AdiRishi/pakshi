import type { Database } from "@pakshi/runtime";
import type {
  Answers,
  ExportQuery,
  InboxPage,
  InboxQuery,
  SubmissionDetail,
} from "@repo/forms-contract";
import { and, desc, eq, getTableColumns, lte, sql, type SQL } from "drizzle-orm";
import * as Effect from "effect/Effect";

import type { Deliveries } from "./deliveries.js";
import { revisions, submissions, tombstones, uploads } from "./tables.js";

const pageSize = 25;

const withFilenames = sql`json_patch(${submissions.answers},
  (SELECT json_group_object(${uploads.question}, ${uploads.filename}) FROM ${uploads}
    WHERE ${uploads.receipt} = ${submissions.receipt}))`;
/**
 * Staff see a file's name where the visitor's browser sent an upload's ID. Drizzle removes the
 * table names from columns directly inside a selected fragment, which would compare
 * `uploads.receipt` with itself. It leaves a nested fragment alone.
 */
const staffAnswers = sql<Answers>`${withFilenames}`.mapWith(submissions.answers);
const isUnread = sql`${submissions.read} = 0 AND ${submissions.archived} = 0`;

const { receipt, form, revision, locale, submittedAt, read, archived } =
  getTableColumns(submissions);
const columns = {
  receipt,
  form,
  revision,
  locale,
  submittedAt,
  read,
  archived,
  answers: staffAnswers,
};

export interface Position {
  readonly submittedAt: number;
  readonly receipt: string;
}

interface Range {
  readonly revision: number;
  readonly before: Position | undefined;
  readonly limit: number;
}

const newerThan = (position: SQL) =>
  sql`(${submissions.submittedAt}, ${submissions.receipt}) < (${position})`;

const withStatus = {
  active: eq(submissions.archived, false),
  archived: eq(submissions.archived, true),
  // The + stops SQLite from using the unread index, which would sort every unread request.
  unread: sql`+${submissions.read} = 0 AND ${submissions.archived} = 0`,
  all: undefined,
};

function matching({ status = "active", q, form }: Pick<InboxQuery, "status" | "q" | "form">) {
  const search = q?.trim();
  const has = (value: SQL | typeof submissions.receipt | typeof submissions.form) =>
    sql`instr(lower(${value}), lower(${search}))`;
  return and(
    withStatus[status],
    form ? eq(submissions.form, form) : undefined,
    search
      ? sql`(${has(submissions.receipt)} OR ${has(submissions.form)}
          OR EXISTS (SELECT 1 FROM json_each(${staffAnswers}) WHERE ${has(sql`value`)}))`
      : undefined,
  );
}

/** One page of an export, which only covers the revisions that existed when it began. */
export function exportPage(
  { db, run }: Database["Service"],
  query: ExportQuery,
  { revision, before, limit }: Range,
) {
  return run(
    db
      .select(columns)
      .from(submissions)
      .where(
        and(
          matching(query),
          lte(submissions.revision, revision),
          before && newerThan(sql`${before.submittedAt}, ${before.receipt}`),
        ),
      )
      .orderBy(desc(submissions.submittedAt), desc(submissions.receipt))
      .limit(limit),
  );
}

const withLocale = <Row extends { readonly locale: string | null }>({ locale, ...row }: Row) => ({
  ...row,
  ...(locale !== null && { locale }),
});

export function openInbox({ db, run }: Database["Service"], deliveries: Deliveries) {
  const unread = Effect.map(
    run(
      db
        .select({ unread: sql<number>`count(*)` })
        .from(submissions)
        .where(isUnread),
    ),
    ([row]) => row?.unread ?? 0,
  );

  const page = Effect.fnUntraced(function* (query: InboxQuery): Effect.fn.Return<InboxPage, Error> {
    const { cursor } = query;
    // A deleted submission still marks its place in the list.
    const position = sql`SELECT ${submissions.submittedAt}, ${submissions.receipt} FROM ${submissions}
        WHERE ${submissions.receipt} = ${cursor}
      UNION ALL SELECT ${tombstones.submittedAt}, ${tombstones.receipt} FROM ${tombstones}
        WHERE ${tombstones.receipt} = ${cursor}`;
    const rows = yield* run(
      db
        .select(columns)
        .from(submissions)
        .where(and(matching(query), cursor === undefined ? undefined : newerThan(position)))
        .orderBy(desc(submissions.submittedAt), desc(submissions.receipt))
        .limit(pageSize + 1),
    );
    const items = rows.slice(0, pageSize);
    const outcome = yield* deliveries.find(items.map((row) => row.receipt));
    return {
      items: items.map((row) => ({
        ...withLocale(row),
        notification: outcome(row.receipt, "notification")?.status ?? null,
        webhook: outcome(row.receipt, "webhook")?.status ?? null,
      })),
      unread: yield* unread,
      nextCursor: rows.length > pageSize ? (items.at(-1)?.receipt ?? null) : null,
    };
  });

  const open = Effect.fnUntraced(function* (
    receipt: string,
  ): Effect.fn.Return<SubmissionDetail | null, Error> {
    const [row] = yield* run(
      db
        .select({ ...columns, questions: revisions.questions })
        .from(submissions)
        .innerJoin(
          revisions,
          and(eq(revisions.form, submissions.form), eq(revisions.revision, submissions.revision)),
        )
        .where(eq(submissions.receipt, receipt)),
    );
    if (!row) return null;
    const files = yield* run(db.select().from(uploads).where(eq(uploads.receipt, receipt)));
    const outcome = yield* deliveries.find([receipt]);
    return {
      ...withLocale(row),
      attachments: Object.fromEntries(
        files.map(({ question, filename, type, size }) => [question, { filename, type, size }]),
      ),
      notification: outcome(receipt, "notification"),
      webhook: outcome(receipt, "webhook"),
    };
  });

  const mark = Effect.fnUntraced(function* (
    receipt: string,
    change: { readonly read?: boolean; readonly archived?: boolean },
  ) {
    const marked = yield* run(
      db
        .update(submissions)
        .set(change)
        .where(eq(submissions.receipt, receipt))
        .returning({ receipt: submissions.receipt }),
    );
    return marked.length > 0;
  });

  return { unread, page, open, mark };
}
