import {
  EmailPartSchema,
  EmailPurposeSchema,
  PermissionSchema,
  SaidSchema,
} from "@repo/definition/schema";
import type { EmailPurpose } from "@repo/definition/wire";
import { job } from "@repo/module/contract";
import {
  Bucket,
  Call,
  CantRunAgain,
  Database,
  Refusal,
  RetryJob,
  rowsOf,
  log,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Brand } from "../changing/brand.ts";
import type { Attachment } from "../email.ts";
import { StaffAddresses } from "../staff-addresses.ts";
import { forStaff } from "../texts/staff/index.ts";
import { composeEmail } from "../writing/compose.tsx";
import { archive } from "./archive.ts";
import {
  Delivery,
  type DeliveryFailed,
  type DeliveryRefused,
  DeliveryUncertain,
} from "./delivery.ts";
import { providerTimeout } from "./history.ts";
import type { EmailDestination } from "./source.ts";

export const deliverJob = job("email.deliver", {
  /** Names this email to one person, also when the job runs twice. */
  id: Schema.String,
  purpose: EmailPurposeSchema,
  to: Schema.String,
  /** Only for approved one-offs. A guest has no account, but still needs the inbox check. */
  approvedAccountId: Schema.optionalKey(Schema.NullOr(Schema.String)),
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

const readBrand = rowsOf(
  Schema.Struct({
    brand: Schema.fromJsonString(Brand),
    template: Schema.NullOr(Schema.String),
    uncertain: Schema.BooleanFromBit,
  }),
);
export const uncertainDelivery = forStaff.said("uncertain");
const hold = Effect.die(
  new CantRunAgain({
    message: "The provider may already have accepted this email.",
    says: uncertainDelivery,
  }),
);
const readAttempt = rowsOf(Schema.Struct({ number: Schema.Int }));
const writeSaid = Schema.encodeSync(Schema.fromJsonString(SaidSchema));

const markTrouble = Effect.fnUntraced(function* (
  error: DeliveryRefused | DeliveryFailed | DeliveryUncertain,
  number: number,
) {
  const { sql } = yield* Database;
  const about = error._tag === "DeliveryRefused" ? error.about : "service";
  const state = {
    DeliveryRefused: "refused",
    DeliveryFailed: "retrying",
    DeliveryUncertain: "uncertain",
  }[error._tag];
  const why = error._tag === "DeliveryUncertain" ? uncertainDelivery : error.says;
  const says = about === "reader" || !why ? null : writeSaid(why);
  yield* sql`UPDATE email_attempts SET state = ${state}, updated_at = ${yield* Clock.currentTimeMillis},
    trouble = ${about}, says = ${says} WHERE number = ${number}`;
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

export type StillAllowed = (
  destination: Pick<EmailDestination, "email" | "accountId">,
) => Effect.Effect<boolean, never, Database | Call>;

export const deliver = Effect.fn("email.deliver")(
  function* (asked: typeof deliverJob.payloadSchema.Type, stillAllowed: StillAllowed) {
    const {
      id,
      purpose: storedPurpose,
      to,
      staffPermission,
      approvedAccountId,
      replyTo,
      unsubscribe,
      until,
      attachments: attached,
      ...letter
    } = asked;
    const { sql } = yield* Database;
    const { definition: site } = (yield* Call).release;
    const [queued] = yield* readBrand(sql`SELECT brand, template,
      EXISTS (SELECT 1 FROM email_attempts WHERE delivery = ${id} AND state IN ('sending', 'uncertain')) AS uncertain
      FROM email_deliveries WHERE id = ${id} AND skipped_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM email_attempts WHERE delivery = ${id}
        AND state IN ('accepted', 'captured'))`);
    if (!queued) return;
    if (queued.uncertain) return yield* hold;
    const now = yield* Clock.currentTimeMillis;
    const pending = sql`NOT EXISTS (SELECT 1 FROM email_attempts WHERE delivery = ${id}
      AND state IN ('accepted', 'captured', 'sending', 'uncertain'))`;
    const skip = (at: number) => sql`UPDATE email_deliveries SET skipped_at = ${at}
      WHERE id = ${id} AND skipped_at IS NULL AND ${pending}`;
    const expired = Effect.fnUntraced(function* (at: number) {
      yield* skip(at);
      return yield* new Refusal({
        code: "invalid",
        message: site.email ? "The email has expired." : "This site no longer sends email.",
        says: forStaff.said(site.email ? "tooLate" : "stopped"),
      });
    });
    if (!site.email || (until !== null && now >= until)) return yield* expired(now);
    const delivery = yield* Delivery;
    const provider = yield* delivery.state;
    if (provider === "missing")
      return yield* Effect.die(new Error("No email provider is configured."));
    const composed = yield* Effect.promise(() => composeEmail(letter, queued.brand));
    const from = senderOf(site.email.from, queued.brand.name);
    const attachments = (yield* Effect.forEach(attached, readAttachment)).flat();
    if (staffPermission) {
      const readers = yield* (yield* StaffAddresses).list(staffPermission, to).pipe(Effect.orDie);
      if (!readers.length) {
        yield* skip(yield* Clock.currentTimeMillis);
        return;
      }
    }
    if (
      approvedAccountId !== undefined &&
      !(yield* stillAllowed({ email: to, accountId: approvedAccountId }))
    ) {
      yield* skip(yield* Clock.currentTimeMillis);
      return;
    }
    // A lost response or an interrupted worker cannot prove that the provider rejected this attempt.
    const at = yield* Clock.currentTimeMillis;
    if (until !== null && at >= until) return yield* expired(at);
    const [attempt] = yield* readAttempt(sql`INSERT INTO email_attempts
      (delivery, sender, updated_at, state, missing_files)
      SELECT ${id}, ${from.address}, ${at}, 'sending',
        ${attached.length - attachments.length}
      FROM email_deliveries WHERE id = ${id} AND skipped_at IS NULL AND ${pending}
      RETURNING number`);
    if (!attempt) return;
    // Waiting jobs use "code" for every encrypted message. Only authentication jobs have an expiry.
    const isSecret = storedPurpose === "code";
    const purpose: EmailPurpose =
      isSecret && until !== null ? "code" : unsubscribe === null ? "notice" : "letter";
    const sending = { id, purpose, from, to, replyTo, unsubscribe, ...composed, attachments };
    const copy = archive(asked, attempt.number, at, composed, queued);
    const reference = yield* delivery.deliver(sending, isSecret).pipe(
      Effect.withSpan("email.send"),
      Effect.timeoutOrElse({
        duration: until === null ? providerTimeout : "5 seconds",
        orElse: () =>
          Effect.fail(
            new DeliveryUncertain({ message: "The email service didn't answer in time." }),
          ),
      }),
      Effect.tapError((error) => markTrouble(error, attempt.number)),
      Effect.tapError(() => copy),
      Effect.catchTags({
        DeliveryUncertain: () => hold,
        DeliveryRefused: ({ message, says }) =>
          Effect.fail(new Refusal({ code: "invalid", message, says })),
        DeliveryFailed: ({ message, says, againAt }) => new RetryJob({ message, says, againAt }),
      }),
    );
    const state = provider === "pretend" ? "captured" : "accepted";
    yield* sql`UPDATE email_attempts SET state = ${state}, provider_id = ${reference ?? null},
      trouble = NULL, updated_at = ${yield* Clock.currentTimeMillis} WHERE number = ${attempt.number}`.pipe(
      Effect.retry({ times: 2 }),
      Effect.catch((error) => log.error("An email is sent, but not marked", error)),
    );
    yield* copy;
  },
  Effect.catchTag("SqlError", Effect.die),
);
