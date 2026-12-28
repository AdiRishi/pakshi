import { SaidSchema } from "@repo/definition/schema";
import { write } from "@repo/definition/texts";
import { Call, Database, rowsOf, staffReader } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { DeliveryRecord } from "../contract/index.ts";
import { Delivery } from "./delivery.ts";
import { senderOf } from "./jobs.ts";

const readLast = rowsOf(
  Schema.Struct({
    sentAt: Schema.NullOr(Schema.Int),
    trouble: DeliveryRecord.fields.trouble,
    says: Schema.NullOr(Schema.fromJsonString(SaidSchema)),
  }),
);

function stateAfter(trouble: typeof DeliveryRecord.Type.trouble, sentAt: number | null) {
  if (trouble === "sender") return "unverified";
  if (trouble !== null) return "refused";
  return sentAt === null ? "unused" : "ready";
}

/** Whether emails go out. The last one is the only proof, because nobody can ask Cloudflare. */
export const standing = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { email } = (yield* Call).release.definition;
  const address = email && senderOf(email.from, "").address;
  const [last] = yield* readLast(sql`SELECT
    (SELECT max(updated_at) FROM email_attempts WHERE sender = ${address ?? null}
      AND state IN ('accepted', 'captured')) AS sentAt, trouble, says
    FROM email_attempts WHERE sender = ${address ?? null} AND state <> 'sending'
    ORDER BY updated_at DESC, number DESC LIMIT 1`);
  const { sentAt = null, trouble = null, says = null } = last ?? {};
  const connected = yield* (yield* Delivery).state;
  return {
    state: connected === "ready" ? stateAfter(trouble, sentAt) : connected,
    from: email?.from ?? null,
    lastSentAt: sentAt,
    why: says && write(says, yield* staffReader),
  } as const;
});
