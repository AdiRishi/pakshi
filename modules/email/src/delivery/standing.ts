import { SaidSchema } from "@repo/definition/schema";
import { write } from "@repo/definition/texts";
import { Call, Database, rowsOf, staffReader } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Delivery } from "./delivery.ts";
import { senderOf } from "./jobs.ts";

const readLast = rowsOf(
  Schema.Struct({
    sentAt: Schema.NullOr(Schema.Int),
    trouble: Schema.NullOr(Schema.Literals(["sender", "reader", "service"])),
    says: Schema.NullOr(Schema.fromJsonString(SaidSchema)),
  }),
);

function stateAfter(trouble: "sender" | "reader" | "service" | null, sentAt: number | null) {
  if (trouble === "sender") return "unverified";
  if (trouble !== null) return "refused";
  return sentAt === null ? "unused" : "ready";
}

/** Whether emails go out. The last one is the only proof, because nobody can ask Cloudflare. */
export const standing = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { email } = (yield* Call).release.definition;
  const address = email && senderOf(email.from, "").address;
  const [last] = yield* readLast(sql`SELECT sent_at AS sentAt, trouble, says FROM email_last
    WHERE address = ${address ?? null}`);
  const { sentAt = null, trouble = null, says = null } = last ?? {};
  const connected = yield* (yield* Delivery).state;
  return {
    state: connected === "ready" ? stateAfter(trouble, sentAt) : connected,
    from: email?.from ?? null,
    lastSentAt: sentAt,
    why: says && write(says, yield* staffReader),
  } as const;
});
