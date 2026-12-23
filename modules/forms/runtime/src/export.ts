import type { D1Database, D1Result } from "@cloudflare/workers-types";
import type { Answers, InboxItem, InboxQuery, PublishedForm } from "@repo/forms-contract";
import { DateTime, Effect, Predicate } from "effect";

import * as Inbox from "./inbox.js";

type ExportQuery = Omit<InboxQuery, "cursor"> & { form: string };
type Cell = Answers[string] | undefined;

const encoder = new TextEncoder();
const formula = /^[\s\p{Cc}\p{Cf}]*[=+@\-\t\r\n＝＋＠－]/u;

function cell(value: Cell) {
  if (value === undefined) return "";
  if (Predicate.isNumber(value) || Predicate.isBoolean(value)) return String(value);
  const text = Predicate.isString(value) ? value : JSON.stringify(value);
  return `"${formula.test(text) ? "'" : ""}${text.replaceAll('"', '""')}"`;
}

function line(cells: Cell[]) {
  return encoder.encode(cells.map(cell).join(",") + "\r\n");
}

export function makeExportCsv(
  db: Pick<D1Database, "prepare">,
  get: (name: string) => Effect.Effect<PublishedForm | null>,
  decodeRows: (rows: D1Result["results"]) => readonly Omit<InboxItem, "notification">[],
) {
  return Effect.fnUntraced(function* (query: ExportQuery) {
    const form = yield* get(query.form);
    if (!form) return null;
    const { revision } = form;
    const columns = yield* Effect.promise(() =>
      db
        .prepare(`SELECT DISTINCT q.value ->> '$.id' AS id
          FROM forms_revisions r, json_each(r.questions) q
          WHERE r.form = ? AND r.revision <= ? ORDER BY id`)
        .bind(query.form, revision)
        .all<{ id: string }>(),
    );
    const ids = columns.results.map(({ id }) => id);
    let before: Inbox.Position | undefined;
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
        const page = await Inbox.page(db, query, { revision, before }).all();
        const rows = decodeRows(page.results);
        for (const row of rows) {
          controller.enqueue(
            line([
              row.receipt,
              row.form,
              row.revision,
              row.locale,
              DateTime.formatIso(DateTime.makeUnsafe(row.submittedAt)),
              row.read,
              row.archived,
              ...ids.map((id) => (Object.hasOwn(row.answers, id) ? row.answers[id] : undefined)),
            ]),
          );
        }
        before = rows.at(-1);
        if (rows.length < Inbox.pageSize) controller.close();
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
}
