import { Database, Jobs } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { invoices } from "../contract/index.ts";
import { catchUpJob } from "../jobs.ts";
import { isHeld } from "../keeping/restores.ts";
import type { Asked } from "./issue.ts";

export const AskedText = Schema.fromJsonString(invoices.operations.issue.input);
const write = Schema.encodeSync(AskedText);

/**
 * Whether a document has to wait although there is an issuer. After a restore, a copy in the bucket
 * can have the next number already, or only staff know it. And what waits keeps its order: an invoice
 * comes before its credit note.
 */
export const waitsForItsNumber = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [owed] = yield* sql`SELECT 1 FROM invoices_owed LIMIT 1`;
  return owed !== undefined || (yield* isHeld);
});

export const putOff = Effect.fnUntraced(function* (asked: Asked) {
  const { sql } = yield* Database;
  yield* sql`INSERT INTO invoices_owed (once, asked, asked_at)
    VALUES (${asked.once}, ${write(asked)}, ${yield* Clock.currentTimeMillis})
    ON CONFLICT DO NOTHING`;
  yield* yield* (yield* Jobs).save(catchUpJob, {}, { key: "all" });
});
