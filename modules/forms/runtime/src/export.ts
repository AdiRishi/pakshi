import { csvFile, type Database } from "@pakshi/runtime";
import type { Answers, ExportQuery } from "@repo/forms-contract";
import { and, eq, lte, sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Stream from "effect/Stream";

import { exportPage, type Position } from "./inbox.js";
import type { Questions } from "./questions.js";
import { revisions } from "./tables.js";

const pageSize = 250;

const cellOf = (answer: Answers[string] | undefined) =>
  Predicate.isString(answer) || Predicate.isNumber(answer) || Predicate.isBoolean(answer)
    ? answer
    : answer && JSON.stringify(answer);

/** One column for each question that the form ever asked, so no answer is left out. */
export const openExport = (database: Database["Service"], questions: Questions) =>
  Effect.fnUntraced(function* (query: ExportQuery) {
    const { db, run } = database;
    const form = yield* questions.get(query.form);
    if (!form) return null;
    const { revision } = form;
    const asked = yield* run(
      db
        .select({ questions: revisions.questions })
        .from(revisions)
        .where(and(eq(revisions.form, query.form), lte(revisions.revision, revision)))
        .orderBy(sql`${revisions.revision}`),
    );
    const ids = [...new Set(asked.flatMap((row) => row.questions.map(({ id }) => id)))].sort();
    const pages = Stream.paginate(
      undefined,
      Effect.fnUntraced(function* (before: Position | undefined) {
        const rows = yield* exportPage(database, query, { revision, before, limit: pageSize });
        const cells = rows.map(({ answers, ...row }) => [
          row.receipt,
          row.form,
          row.revision,
          row.locale,
          new Date(row.submittedAt).toISOString(),
          row.read,
          row.archived,
          ...ids.map((id) => cellOf(Object.hasOwn(answers, id) ? answers[id] : undefined)),
        ]);
        const last = rows.length < pageSize ? undefined : rows.at(-1);
        return [[cells], Option.fromUndefinedOr(last)] as const;
      }),
    );
    const headings = ["receipt", "form", "revision", "locale", "submittedAt", "read", "archived"];
    return yield* csvFile("submissions", [...headings, ...ids.map((id) => `answer.${id}`)], pages);
  });
