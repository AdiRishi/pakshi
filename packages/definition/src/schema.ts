import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

import { Name, Names, PermissionSchema } from "./shared-schema.ts";
import { SiteDefinitionSchema } from "./site/site-schema.ts";
import type { SiteDefinition } from "./site/site.ts";
import { describeIssue } from "./strictly.ts";
import type { Said, Value } from "./texts/said.ts";
import type { AppUser } from "./wire.ts";
import type { EmailPart, EmailPurpose, OutgoingEmail, SiteEmailPart } from "./wire/email.ts";

export { FieldsSchema } from "./fields/fields-schema.ts";
export { PermissionSchema } from "./shared-schema.ts";
export {
  EmailValues,
  JoinSchema,
  RecordsViewSchema,
  SiteTextsSchema,
  StudioMenuEntry,
  StudioMenuItem,
  StudioReplacement,
  StudioSchema,
} from "./site/site-schema.ts";
export { UsageDays, UsageReport } from "./usage.ts";
export { strictly } from "./strictly.ts";
export {
  StaffMoney,
  TranscriptLines,
  WireDate,
  WireImage,
  WireMoney,
  WireText,
} from "./wire/wire-schema.ts";

export { describeIssue, SiteDefinitionSchema };

/** The release name depends on the order of the keys the site sent. */
export function parseSiteDefinition(text: string): SiteDefinition {
  const definition: unknown = JSON.parse(text);
  try {
    Schema.asserts(SiteDefinitionSchema, definition);
    return definition;
  } catch (error) {
    if (error instanceof Error && SchemaIssue.isIssue(error.cause))
      throw new Error(describeIssue(error.cause), { cause: error.cause });
    throw error;
  }
}

const optional = Schema.optionalKey;

/** The session details that the app supplies, either on a visit or when a user changes. */
export const AppUserSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  email: Schema.NullOr(Schema.String),
  emailVerified: Schema.Boolean,
  name: optional(Schema.NullOr(Schema.String)),
  phone: optional(Schema.NullOr(Schema.String)),
}) satisfies Schema.Codec<AppUser>;

const Several = Schema.Array(Schema.suspend((): Schema.Codec<Said> => SaidSchema));
const ValueSchema: Schema.Codec<Value> = Schema.Union([
  Schema.Finite,
  Schema.Struct({ minorUnits: Schema.Int, currency: Name }),
  Schema.Struct({ day: Schema.Finite, timeZone: Name }),
  Schema.Struct({ moment: Schema.Finite, timeZone: Name }),
  Schema.Struct({ languages: Names }),
  Schema.Struct({ all: Several }),
  Schema.Struct({ oneOf: Several }),
  Schema.suspend((): Schema.Codec<Said> => SaidSchema),
]);
/** What Pakshi says to somebody, before it is in any language. */
export const SaidSchema: Schema.Codec<Said> = Schema.Union([
  Schema.String,
  Schema.Struct({
    key: Schema.String,
    values: optional(Schema.Record(Schema.String, ValueSchema)),
  }),
  Schema.Struct({ lines: Several }),
  Several,
]);

export const PressedBySchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  press: Schema.String,
  button: Schema.NullOr(Schema.String),
  selection: Schema.optionalKey(Schema.String),
  forReport: Schema.optionalKey(Schema.Literal(true)),
  record: Schema.optionalKey(
    Schema.Struct({
      collection: Schema.String,
      id: Schema.String,
      action: Schema.optionalKey(Schema.String),
      needs: Schema.optionalKey(Schema.Array(PermissionSchema)),
      scope: Schema.optionalKey(
        Schema.Struct({
          directory: Schema.String,
          key: Schema.String,
          target: Schema.String,
          version: Schema.String,
        }),
      ),
    }),
  ),
  permissions: Schema.Array(PermissionSchema),
  hasAuthenticator: Schema.Boolean,
  passedSecondStep: Schema.Boolean,
});

const EmailRow = Schema.Tuple([Schema.String, Schema.String]);
const EmailLink = Schema.Struct({ label: Schema.String, url: Schema.String });
export const EmailRecipientSchema = Schema.Union([
  Schema.String,
  Schema.Struct({ staff: PermissionSchema }),
]);
const Heading = Schema.Struct({ heading: Schema.String });
const Paragraph = Schema.Struct({ text: Schema.String });
const Button = Schema.Struct({ button: EmailLink });
const DraftPicture = Schema.Struct({
  /** Null on open when the selected picture is no longer available to this person. */
  picture: Schema.NullOr(
    Schema.Struct({
      /** The ID in Media, or null while choosing a picture. */
      file: Schema.NullOr(Schema.String.check(Schema.isUUID())),
      alt: Schema.String,
    }),
  ),
});
export const EmailDraftPartSchema = Schema.Union([Heading, Paragraph, Button, DraftPicture]);
const designParts = [
  Heading,
  Button,
  Schema.Struct({ picture: Schema.Struct({ url: Schema.String, alt: Schema.String }) }),
] as const;
export const SiteEmailPartSchema: Schema.Codec<SiteEmailPart> = Schema.Union([
  ...designParts,
  Paragraph,
]);
export const EmailPartSchema: Schema.Codec<EmailPart> = Schema.Union([
  ...designParts,
  Schema.Struct({
    text: Schema.Union([
      Schema.String,
      Schema.Array(Schema.Union([Schema.String, Schema.Struct({ address: Schema.String })])),
    ]),
  }),
  Schema.Struct({ small: Schema.String }),
  Schema.Struct({ link: EmailLink }),
  Schema.Struct({ code: Schema.String }),
  Schema.Struct({
    things: Schema.Array(Schema.Struct({ title: Schema.String, detail: optional(Schema.String) })),
  }),
  Schema.Struct({ table: Schema.Array(EmailRow), total: optional(EmailRow) }),
  Schema.Struct({ facts: Schema.Array(EmailRow) }),
]);

export const EmailPurposeSchema: Schema.Codec<EmailPurpose> = Schema.Literals([
  "code",
  "letter",
  "notice",
]);

export const OutgoingEmailSchema: Schema.Codec<OutgoingEmail> = Schema.Struct({
  id: Schema.String,
  purpose: EmailPurposeSchema,
  from: Schema.Struct({ name: Schema.String, address: Schema.String }),
  to: Schema.String,
  replyTo: Schema.NullOr(Schema.String),
  unsubscribe: Schema.NullOr(Schema.String),
  subject: Schema.String,
  text: Schema.String,
  html: Schema.String,
  attachments: Schema.Array(
    Schema.Struct({ name: Schema.String, type: Schema.String, content: Schema.String }),
  ),
});
