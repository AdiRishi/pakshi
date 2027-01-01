import type { InputOf } from "@repo/module/contract";
import { type Call, Database, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { email } from "../contract/index.ts";
import { remember } from "./history.ts";

const EmailSource = Schema.Struct({
  collection: Schema.String,
  id: Schema.String,
  /** The storage key of the field that supplied the address, if any. */
  field: Schema.NullOr(Schema.String),
});
export type EmailSource = typeof EmailSource.Type;

export const EmailDestination = Schema.Struct({
  email: Schema.String,
  accountId: Schema.NullOr(Schema.String),
  source: Schema.NullOr(EmailSource),
});
export type EmailDestination = typeof EmailDestination.Type;

const readSource = rowsOf(EmailSource);

export type CanReadSource<Services> = (
  source: EmailSource,
) => Effect.Effect<boolean, never, Services | Call>;

export const sourceFor = <Services>(canRead: CanReadSource<Services>) =>
  Effect.fn("email.source")(function* ({ delivery }: InputOf<typeof email, "source">) {
    const { sql } = yield* Database;
    const cutoff = (yield* Clock.currentTimeMillis) - remember;
    const [source] = yield* readSource(sql`SELECT s.collection, s.record AS id, s.field
      FROM email_sources s JOIN email_deliveries d ON d.id = s.delivery
      WHERE s.delivery = ${delivery} AND d.queued_at >= ${cutoff}`);
    if (!source || !(yield* canRead(source))) return null;
    return { collection: source.collection, id: source.id };
  }, Effect.orDie);
