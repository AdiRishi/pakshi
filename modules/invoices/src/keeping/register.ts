import { dayOf } from "@repo/definition/time";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Kind } from "../contract/document.ts";
import type { Kept } from "../issuing/kept.ts";
import { inBucket } from "./bucket.ts";
import { folder } from "./files.ts";

export const register = `${folder}series/`;
const Serial = Schema.fromJsonString(
  Schema.Struct({
    issuerId: Schema.String,
    kind: Kind,
    prefix: Schema.String,
    count: Schema.Int,
    id: Schema.String,
    keepUntil: Schema.String,
    timeZone: Schema.optionalKey(Schema.String),
  }),
);
const read = Schema.decodeOption(Serial);
const write = Schema.encodeSync(Serial);

/** The high water mark contains no customer details and outlives the archived documents. */
export const reserve = ({
  issuer: { id: issuerId, timeZone },
  id,
  prefix,
  count,
  keepUntil,
  document: { kind },
}: Kept) =>
  inBucket(async (bucket) => {
    const key = `${register}${issuerId}/${kind}/${encodeURIComponent(prefix)}`;
    const value = write({ issuerId, id, prefix, count, kind, keepUntil, timeZone });
    for (;;) {
      const current = await bucket.get(key);
      if (current) {
        const serial = read(await current.text());
        if (serial._tag === "None") throw new Error("The invoice series is unreadable.");
        if (serial.value.count === count && serial.value.id !== id)
          throw new Error("Another document already has this serial.");
        if (serial.value.count >= count) return;
      }
      const onlyIf = current ? { etagMatches: current.etag } : { etagDoesNotMatch: "*" };
      if (await bucket.put(key, value, { onlyIf })) return;
    }
  });

export const restoreSeries = Effect.fnUntraced(function* (key: string, now: number) {
  const text = yield* inBucket(async (bucket) => (await bucket.get(key))?.text());
  if (!text) return false;
  const known = read(text);
  if (known._tag === "None") return false;
  const { issuerId, kind, prefix, count, id } = known.value;
  const { sql } = yield* Database;
  yield* sql`INSERT INTO invoices_series (issuer_id, kind, prefix, next)
    VALUES (${issuerId}, ${kind}, ${prefix}, ${count + 1})
    ON CONFLICT DO UPDATE SET next = max(next, excluded.next)`;
  const [copy] = yield* sql`SELECT 1 FROM invoices_documents WHERE id = ${id}`;
  // Older registers lack a zone. A missing copy is safe only once the day has begun everywhere.
  return (
    copy !== undefined || known.value.keepUntil <= dayOf(now, known.value.timeZone ?? "-23:59")
  );
});
