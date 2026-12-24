import type { Database } from "@pakshi/runtime";
import type { Answers, ExportQuery } from "@repo/forms-contract";
import { and, eq, lte, sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import { exportPage, pageSize } from "./inbox.js";
import type { Questions } from "./questions.js";
import { revisions } from "./tables.js";

type Cell = Answers[string] | null | undefined;

const encoder = new TextEncoder();
const formula = /^[\s\p{Cc}\p{Cf}]*[=+@\-\t\r\n＝＋＠－]/u;

function cell(value: Cell) {
  if (value === undefined || value === null) return "";
  if (Predicate.isNumber(value) || Predicate.isBoolean(value)) return String(value);
  const text = Predicate.isString(value) ? value : JSON.stringify(value);
  return `"${formula.test(text) ? "'" : ""}${text.replaceAll('"', '""')}"`;
}

function line(cells: Cell[]) {
  return encoder.encode(cells.map(cell).join(",") + "\r\n");
}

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
    let before: { submittedAt: number; receipt: string } | undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          line([
            "receipt",
            "form",
            "revision",
            "locale",
            "submittedAt",
            "read",
            "archived",
            ...ids.map((id) => `answer.${id}`),
          ]),
        );
      },
      async pull(controller) {
        const rows = await Effect.runPromise(exportPage(database, query, { revision, before }));
        for (const { answers, ...row } of rows) {
          controller.enqueue(
            line([
              row.receipt,
              row.form,
              row.revision,
              row.locale,
              new Date(row.submittedAt).toISOString(),
              row.read,
              row.archived,
              ...ids.map((id) => (Object.hasOwn(answers, id) ? answers[id] : undefined)),
            ]),
          );
        }
        before = rows.at(-1);
        if (rows.length < pageSize) controller.close();
      },
    });
    return new Response(body, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="submissions.csv"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
