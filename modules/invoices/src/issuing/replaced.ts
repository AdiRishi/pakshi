import type { SqlClient } from "effect/sql/SqlClient";

/** Whether a credit note says that another invoice takes the place of this one, a row named `d`. */
export const isReplaced = (sql: SqlClient) =>
  sql<object>`EXISTS (SELECT 1 FROM invoices_documents c, json_each(c.content, '$.document.corrects') w
    WHERE c.source = d.source AND c.source_id = d.source_id AND c.kind = 'credit_note'
      AND c.content ->> '$.document.replacedBy' IS NOT NULL AND w.value ->> 'number' = d.number)`;
