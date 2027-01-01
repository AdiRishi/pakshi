import { SaidSchema } from "@repo/definition/schema";
import { write } from "@repo/definition/texts";
import { Call, Database, rowsOf, staffReader } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { DeliveryRecord } from "../contract/index.ts";
import { forStaff } from "../texts/staff/index.ts";
import { Delivery } from "./delivery.ts";
import { providerTimeout } from "./history.ts";
import { senderOf } from "./jobs.ts";

const readLast = rowsOf(
  Schema.Struct({
    uncertain: Schema.BooleanFromBit,
    sentAt: Schema.NullOr(Schema.Int),
    trouble: DeliveryRecord.fields.trouble,
    says: Schema.NullOr(Schema.fromJsonString(SaidSchema)),
  }),
);

function stateAfter(
  uncertain: boolean,
  trouble: typeof DeliveryRecord.Type.trouble,
  sentAt: number | null,
) {
  if (uncertain) return "uncertain";
  if (trouble === "sender") return "unverified";
  if (trouble !== null) return "refused";
  return sentAt === null ? "unused" : "ready";
}

/** Whether emails go out. The last one is the only proof, because nobody can ask Cloudflare. */
export const standing = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { email } = (yield* Call).release.definition;
  const own = email && senderOf(email.from, "");
  const deadline = (yield* Clock.currentTimeMillis) - providerTimeout;
  const [last] = yield* readLast(sql`SELECT state IN ('uncertain', 'sending') AS uncertain,
    (SELECT max(updated_at) FROM email_attempts WHERE sender = ${own?.address ?? null}
      AND state IN ('accepted', 'captured')) AS sentAt, trouble, says
    FROM email_attempts WHERE sender = ${own?.address ?? null} AND (state <> 'sending' OR updated_at <= ${deadline})
    ORDER BY updated_at DESC, number DESC LIMIT 1`);
  const { sentAt = null, trouble = null, says = null, uncertain = false } = last ?? {};
  const delivery = yield* Delivery;
  const connected = yield* delivery.state;
  const from = own ? yield* delivery.sender(own.address) : null;
  return {
    state: connected === "ready" ? stateAfter(uncertain, trouble, sentAt) : connected,
    from: own?.name ? `${own.name} <${from}>` : from,
    lastSentAt: sentAt,
    why: uncertain
      ? write(forStaff.said("uncertain"), yield* staffReader)
      : says && write(says, yield* staffReader),
  } as const;
});
