import { job } from "@repo/module/contract";
import { Database, Jobs, letOthersIn, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { invoices } from "../contract/index.ts";
import { readBack } from "../keeping/read-back.ts";
import { isHeld } from "../keeping/restores.ts";
import { findIssuerFor, findKnown, issue, write } from "./issue.ts";
import { AskedText } from "./owed.ts";

/** One that was refused when its turn came. Staff see why, and can try it again. */
export const issueLaterJob = job("invoices.issue_later", invoices.operations.issue.input.fields);
export const issueLater = (asked: typeof issueLaterJob.payloadSchema.Type) =>
  Effect.asVoid(transaction(issue(asked)));

const Owed = Schema.Struct({ number: Schema.Int, asked: AskedText });

/** Issues the oldest that waits. Gives `false` once there is nothing to do, or nobody to issue it. */
const issueNext = Effect.gen(function* () {
  if (yield* isHeld) return false;
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Owed,
    execute: () => sql`SELECT number, asked FROM invoices_owed ORDER BY number LIMIT 1`,
  });
  const [owed] = yield* read();
  if (!owed) return false;
  const { number, asked } = owed;
  const work = Effect.gen(function* () {
    // Its copy can have come back from the bucket.
    if (yield* findKnown(asked)) return true;
    const issuer = yield* findIssuerFor(asked);
    if (issuer) yield* write(asked, issuer, yield* Clock.currentTimeMillis);
    return issuer !== undefined;
  });
  const isDone = yield* transaction(work).pipe(
    Effect.catchTag("Refusal", ({ message, says = null }) =>
      Effect.flatMap(Jobs, ({ giveUp }) =>
        giveUp(issueLaterJob, asked, { key: asked.once, error: message, says, canRunAgain: true }),
      ).pipe(Effect.as(true)),
    ),
  );
  if (isDone) yield* sql`DELETE FROM invoices_owed WHERE number = ${number}`;
  return isDone;
});

/** Issues all that waits for its number, once the copies are read back that can have it already. */
export const catchUp = Effect.gen(function* () {
  yield* readBack;
  while (yield* transaction(issueNext)) yield* letOthersIn;
});
