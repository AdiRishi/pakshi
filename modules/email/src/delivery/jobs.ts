import {
  EmailPartSchema,
  EmailPurposeSchema,
  PermissionSchema,
  SaidSchema,
} from "@repo/definition/schema";
import { job } from "@repo/module/contract";
import { Bucket, Call, Database, Refusal, Site, log } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { readLogo } from "../changing/logo.ts";
import type { Attachment } from "../email.ts";
import { StaffAddresses } from "../staff-addresses.ts";
import { forStaff } from "../texts/staff/index.ts";
import { composeEmail } from "../writing/compose.tsx";
import { Delivery, DeliveryFailed, type DeliveryRefused } from "./delivery.ts";

export const deliverJob = job("email.deliver", {
  /** Names this email to one person, also when the job runs twice. */
  id: Schema.String,
  purpose: EmailPurposeSchema,
  to: Schema.String,
  staffPermission: Schema.optionalKey(PermissionSchema),
  replyTo: Schema.NullOr(Schema.String),
  unsubscribe: Schema.NullOr(Schema.String),
  subject: Schema.String,
  parts: Schema.Array(EmailPartSchema),
  language: Schema.NullOr(Schema.String),
  look: Schema.Literals(["site", "pakshi"]),
  attachments: Schema.Array(
    Schema.Struct({ name: Schema.String, type: Schema.String, key: Schema.String }),
  ),
  /** When what it holds stops working. `null` if it doesn't. */
  until: Schema.NullOr(Schema.Int),
});
/** What staff learn about one that didn't go out. A secret one has no subject here. */
export const ShownEmail = Schema.Struct({
  to: Schema.String,
  staffPermission: Schema.optionalKey(PermissionSchema),
  subject: Schema.optionalKey(Schema.String),
});

/** Longer than a job or a colleague can bring an email back. */
export const remember = 31 * 86_400_000;

/** If this failed the job, everybody would get the email again. */
const markSent = Effect.fnUntraced(
  function* (id: string, address: string) {
    const { sql } = yield* Database;
    const now = yield* Clock.currentTimeMillis;
    yield* sql`INSERT INTO email_sent (id, sent_at) VALUES (${id}, ${now})
      ON CONFLICT DO NOTHING`;
    yield* sql`DELETE FROM email_sent WHERE sent_at < ${now - remember}`;
    yield* sql`INSERT INTO email_last (one, address, sent_at) VALUES (1, ${address}, ${now})
      ON CONFLICT DO UPDATE SET address = excluded.address, sent_at = excluded.sent_at, trouble = NULL, says = NULL`;
  },
  Effect.retry({ times: 2 }),
  Effect.catch((error) => log.error("An email is sent, but not marked", error)),
);

const writeSaid = Schema.encodeSync(Schema.fromJsonString(SaidSchema));

/** Remembers that the last one didn't go out, and why, if that says nothing about its reader. */
const markTrouble = Effect.fnUntraced(function* (
  error: DeliveryRefused | DeliveryFailed,
  address: string,
) {
  const { sql } = yield* Database;
  const about = error._tag === "DeliveryRefused" ? error.about : "service";
  const says = about === "reader" || !error.says ? null : writeSaid(error.says);
  yield* sql`INSERT INTO email_last (one, address, trouble, says)
    VALUES (1, ${address}, ${about}, ${says})
    ON CONFLICT DO UPDATE SET trouble = excluded.trouble, says = excluded.says,
      sent_at = iif(address = excluded.address, sent_at, NULL), address = excluded.address`;
});

/** `from` is an address, or a name with an address in angle brackets. */
export function senderOf(from: string, site: string) {
  const [, name = "", address = from] = /^(.*)<([^<>]+)>\s*$/u.exec(from) ?? [];
  return { name: name.trim() || site, address: address.trim() };
}

/** The email says all that matters itself, so nobody waits for a file that is gone. */
const readAttachment = Effect.fnUntraced(function* ({ name, type, key }: Attachment) {
  const bucket = yield* Bucket;
  const file = yield* Effect.promise(() => bucket.get(key));
  if (file) {
    const bytes = yield* Effect.promise(() => file.bytes());
    return [{ name, type, content: bytes.toBase64() }];
  }
  yield* log.warning("An email goes out without a file that the bucket doesn't have");
  return [];
});

export const deliver = Effect.fn("email.deliver")(
  function* (asked: typeof deliverJob.payloadSchema.Type) {
    const {
      id,
      purpose,
      to,
      staffPermission,
      replyTo,
      unsubscribe,
      until,
      attachments: attached,
      ...letter
    } = asked;
    const { sql } = yield* Database;
    const { definition: site } = (yield* Call).release;
    if (!site.email)
      return yield* new Refusal({
        code: "invalid",
        message: "The site stopped sending emails before this one went out.",
        says: forStaff.said("stopped"),
      });
    if (until !== null && (yield* Clock.currentTimeMillis) >= until)
      return yield* new Refusal({
        code: "invalid",
        message: "What this email holds stopped working before the email could go out.",
        says: forStaff.said("tooLate"),
      });
    const [sent] = yield* sql`SELECT id FROM email_sent WHERE id = ${id}`;
    if (sent) return;
    // A delivery can wait until tomorrow, by which time the recipient may have changed roles.
    if (staffPermission) {
      const readers = yield* (yield* StaffAddresses).list(staffPermission, to).pipe(Effect.orDie);
      if (!readers.length) return;
    }
    const { address } = yield* Site;
    const logo = yield* readLogo;
    const composed = yield* Effect.promise(() => composeEmail(letter, { site, address, logo }));
    const from = senderOf(site.email.from, site.name);
    const attachments = (yield* Effect.forEach(attached, readAttachment)).flat();
    const sending = { id, purpose, from, to, replyTo, unsubscribe, ...composed, attachments };
    yield* (yield* Delivery).deliver(sending).pipe(
      Effect.timeoutOrElse({
        duration: until === null ? "1 minute" : "5 seconds",
        orElse: () =>
          Effect.fail(new DeliveryFailed({ message: "The email service didn't answer in time." })),
      }),
      Effect.tapError((error) => markTrouble(error, from.address)),
      // A job that ends with a refusal isn't tried again.
      Effect.catchTag("DeliveryRefused", ({ message, says }) =>
        Effect.fail(new Refusal({ code: "invalid", message, says })),
      ),
    );
    yield* markSent(id, from.address);
  },
  Effect.catchTags({ DeliveryFailed: Effect.die, SqlError: Effect.die }),
);
