import type { SqlClient } from "effect/sql/SqlClient";

import type { RecordName } from "../rules/taking-over.ts";

/** Whether a payment is for a record that was there before, or created it. */
export const moneyOf = (sql: SqlClient, { collection, id }: RecordName) =>
  sql<object>`((for_collection = ${collection} AND for_id = ${id})
    OR id IN (SELECT payment_id FROM payments_created
      WHERE collection = ${collection} AND record_id = ${id}))`;
