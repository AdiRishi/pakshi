import type { InputOf } from "@repo/module/contract";
import { Bucket, Call, checkPerson, Database, rowsOf, seesAmounts } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { SubmittedEmail, type email } from "../contract/index.ts";
import { remember } from "./history.ts";
import type { CanReadSource } from "./source.ts";

const readMessage = Schema.decodeUnknownSync(Schema.fromJsonString(SubmittedEmail));
const readCopies = rowsOf(
  Schema.Struct({
    state: Schema.String,
    key: Schema.NullOr(Schema.String),
    expiresAt: Schema.Int,
    queuedAt: Schema.Int,
    template: Schema.NullOr(Schema.String),
    omission: Schema.NullOr(Schema.String),
    collection: Schema.NullOr(Schema.String),
    record: Schema.NullOr(Schema.String),
    field: Schema.NullOr(Schema.String),
  }),
);
const unavailable = { state: "unavailable" } as const;

const findCopy = Effect.fnUntraced(function* <Services>(
  delivery: string,
  canRead: CanReadSource<Services>,
) {
  const { sql } = yield* Database;
  const [copy] = yield* readCopies(sql`SELECT c.state, c.key, c.expires_at AS expiresAt, c.omission,
      d.queued_at AS queuedAt, d.template, s.collection, s.record, s.field
    FROM email_deliveries d
    JOIN email_copies c ON c.delivery = d.id
      AND c.attempt = (SELECT max(number) FROM email_attempts WHERE delivery = d.id)
    LEFT JOIN email_sources s ON s.delivery = d.id
    WHERE d.id = ${delivery}`);
  if (!copy || (copy.template === "data.form" && !seesAmounts(yield* Call))) return unavailable;
  const { collection, record, field, expiresAt, key, omission } = copy;
  if (
    collection !== null &&
    record !== null &&
    !(yield* canRead({ collection, id: record, field }))
  )
    return unavailable;
  const now = yield* Clock.currentTimeMillis;
  if (copy.queuedAt < now - remember) return unavailable;
  if (expiresAt <= now) return { state: "expired" } as const;
  if (copy.state === "omitted")
    return { state: omission === "disabled" ? "disabled" : "sensitive" } as const;
  if (copy.state === "writing") return { state: "writing" } as const;
  if (copy.state !== "available" || key === null) return unavailable;
  return { state: "available", key, expiresAt, omitted: omission === "links" } as const;
});

export const copyFor = <Services>(canRead: CanReadSource<Services>) =>
  Effect.fn("email.copy")(
    function* ({ delivery }: InputOf<typeof email, "copy">) {
      yield* checkPerson("settings.edit");
      const copy = yield* findCopy(delivery, canRead);
      if (copy.state !== "available") return copy;
      const bucket = yield* Bucket;
      const message = yield* Effect.promise(async () => {
        const stored = await bucket.get(copy.key);
        if (!stored) return null;
        const body = stored.body.pipeThrough(new DecompressionStream("gzip"));
        return readMessage(await new Response(body).text());
      }).pipe(
        Effect.timeout("10 seconds"),
        Effect.catchCause(() => Effect.succeed(null)),
      );
      if (!message) return unavailable;
      // A retry, erasure or change of access can overtake the bucket read.
      const current = yield* findCopy(delivery, canRead);
      if (current.state !== "available") return current;
      if (current.key !== copy.key) return unavailable;
      return {
        state: current.state,
        expiresAt: current.expiresAt,
        omitted: current.omitted,
        message,
      };
    },
    Effect.catchTag("SqlError", Effect.die),
  );
