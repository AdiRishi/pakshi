import * as Schema from "effect/Schema";

import type { FieldDefinition, Fields } from "./fields/fields.ts";
import { acceptedFormats, refuseFormat } from "./site/format.ts";
import type { Needs, Permission } from "./site/permissions.ts";
import type { CollectionDefinition, Handlers, SiteDefinition } from "./site/site.ts";
import type { Said, SiteTexts, Value } from "./texts/said.ts";
import type { EmailPart, OutgoingEmail } from "./wire/email.ts";
import type { SitePaymentProvider } from "./wire/payment-provider.ts";
import { StaffMoney, WireDate, WireImage, WireMoney, WireText } from "./wire/wire-schema.ts";

const optional = Schema.optionalKey;
const Name = Schema.NonEmptyString;
const Names = Schema.Array(Name);
const Path = Schema.String.check(Schema.isStartingWith("/"));
const Where = Schema.Record(Schema.String, Schema.Json);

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

// SAFETY: `checkTexts` says in sentences what is wrong with them, before a release is prepared. A
// schema would refuse the same with an error that nobody can use.
export const SiteTextsSchema = Schema.Record(Name, Schema.Json) as Schema.Codec<SiteTexts>;

export const PermissionSchema: Schema.Codec<Permission> = Schema.TemplateLiteral([
  Schema.String,
  ".",
  Schema.String,
]);
const NeedsSchema: Schema.Codec<Needs> = Schema.Union([
  Schema.Literal("any staff"),
  PermissionSchema,
  Schema.Array(PermissionSchema),
]);
export const PressedBySchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  press: Schema.String,
  button: Schema.NullOr(Schema.String),
  permissions: Schema.Array(PermissionSchema),
  hasAuthenticator: Schema.Boolean,
  passedSecondStep: Schema.Boolean,
});

const May = Schema.Literals(["edit", "read", "hidden"]);
const named = { label: optional(Schema.String), renamedFrom: optional(Name) };
const common = {
  ...named,
  help: optional(Schema.String),
  optional: optional(Schema.Boolean),
  private: optional(Schema.Boolean),
  staff: optional(May),
  visitor: optional(May),
  changeNeeds: optional(PermissionSchema),
};
const { private: _, ...withoutPrivate } = common;
const translated = { translated: optional(Schema.Boolean) };

export const FieldsSchema: Schema.Codec<Fields> = Schema.Record(
  Name,
  Schema.suspend((): Schema.Codec<FieldDefinition> => Field),
);
const BlockTypes = Schema.Record(Name, FieldsSchema);
const labels = { labels: optional(Schema.Record(Name, Schema.String)) };

const kind = <const Kind extends FieldDefinition["kind"], const Rest extends Schema.Struct.Fields>(
  name: Kind,
  rest: Rest,
) => Schema.Struct({ kind: Schema.Literal(name), ...rest });

const Field = Schema.Union([
  kind("text", {
    ...common,
    ...translated,
    default: optional(Schema.Union([Schema.String, Schema.Record(Name, Schema.String)])),
    multiline: optional(Schema.Boolean),
    format: optional(Schema.Literals(["email", "url", "phone"])),
    maxLength: optional(Schema.Int),
  }),
  kind("slug", { ...named, ...translated, from: Name }),
  kind("richText", { ...common, ...translated, ...labels, blocks: optional(BlockTypes) }),
  kind("number", {
    ...common,
    default: optional(Schema.Finite),
    min: optional(Schema.Finite),
    max: optional(Schema.Finite),
    decimals: optional(Schema.Int),
  }),
  kind("money", { ...common, currency: Name, default: optional(WireMoney) }),
  kind("amount", { ...common, currencies: Names, default: optional(WireMoney) }),
  kind("price", { ...withoutPrivate, currencies: Names }),
  kind("boolean", { ...common, default: optional(Schema.Boolean) }),
  kind("date", { ...common, default: optional(Schema.String) }),
  kind("datetime", common),
  kind("time", { ...common, default: optional(Schema.String) }),
  kind("select", {
    ...common,
    options: Names,
    many: optional(Schema.Boolean),
    max: optional(Schema.Int),
    default: optional(Schema.Union([Schema.String, Names])),
  }),
  kind("image", common),
  kind("file", { ...common, types: optional(Names), maxMb: optional(Schema.Finite) }),
  kind("transcript", { ...common, ...translated, from: optional(Name) }),
  kind("reference", {
    ...common,
    to: Name,
    many: optional(Schema.Boolean),
    max: optional(Schema.Int),
    whenDeleted: optional(Schema.Literals(["refuse", "delete", "clear"])),
  }),
  kind("account", withoutPrivate),
  kind("privateLink", { ...named, path: Path }),
  kind("list", {
    ...common,
    fields: FieldsSchema,
    min: optional(Schema.Int),
    max: optional(Schema.Int),
  }),
  kind("blocks", { ...common, ...labels, types: BlockTypes }),
]);

const Capacity = Schema.Struct({
  name: optional(Name),
  max: Schema.Union([Schema.Int, Schema.Record(Name, Name)]),
  per: optional(Names),
  during: optional(Schema.Tuple([Name, Name])),
  counts: optional(Name),
  where: optional(Where),
});

const Collection: Schema.Codec<CollectionDefinition> = Schema.Struct({
  made: Schema.Literals(["content", "single", "records", "form"]),
  fields: FieldsSchema,
  label: optional(Schema.String),
  path: optional(Path),
  showIf: optional(Schema.Record(Name, Where)),
  capacity: optional(Schema.Array(Capacity)),
  unique: optional(Schema.Array(Names)),
  indexes: optional(Schema.Array(Names)),
  owned: optional(Schema.Boolean),
  whenAccountDeleted: optional(Schema.Literals(["delete", "keep", "refuse", "refuseIfUsed"])),
  staff: optional(May),
  todo: optional(Where),
  retain: optional(Schema.String),
  staffQuestions: optional(Schema.Boolean),
  notify: optional(Schema.Union([Schema.Literal("staff"), Names])),
});

const HandlersSchema: Schema.Codec<Handlers> = Schema.Struct({
  events: Names,
  jobs: Schema.Array(Schema.Struct({ name: Name, cron: Name })),
  actions: Schema.Array(
    Schema.Struct({
      collection: Name,
      name: Name,
      label: Schema.String,
      confirm: optional(Schema.String),
      when: optional(Where),
      needs: NeedsSchema,
      input: FieldsSchema,
    }),
  ),
  reports: Schema.Array(
    Schema.Struct({
      name: Name,
      label: Schema.String,
      help: optional(Schema.String),
      needs: NeedsSchema,
      columns: FieldsSchema,
    }),
  ),
  workflows: Schema.Array(Schema.Struct({ name: Name, input: FieldsSchema })),
});

const ByName = Schema.Record(Name, Schema.String);
const ByCurrency = Schema.Record(Name, Schema.Int);
const PaymentProvider: Schema.Codec<SitePaymentProvider> = Schema.Struct({
  title: Name,
  secrets: ByName,
  account: Name,
  testKeys: optional(Schema.Struct({ secret: Name, begins: Name })),
  least: optional(ByCurrency),
  renewals: optional(
    Schema.Struct({
      most: optional(ByCurrency),
      savesForNothing: Schema.Boolean,
      takesHours: Schema.Finite,
    }),
  ),
  refunds: Schema.Boolean,
  history: Schema.Boolean,
  notices: optional(Schema.Struct({ thanks: Schema.String })),
});

export { describeIssue, strictly } from "./strictly.ts";
export { StaffMoney, WireDate, WireImage, WireMoney, WireText };

const EmailRow = Schema.Tuple([Schema.String, Schema.String]);
const EmailLink = Schema.Struct({ label: Schema.String, url: Schema.String });
export const EmailPartSchema: Schema.Codec<EmailPart> = Schema.Union([
  Schema.Struct({ heading: Schema.String }),
  Schema.Struct({
    text: Schema.Union([
      Schema.String,
      Schema.Array(Schema.Union([Schema.String, Schema.Struct({ address: Schema.String })])),
    ]),
  }),
  Schema.Struct({ small: Schema.String }),
  Schema.Struct({ button: EmailLink }),
  Schema.Struct({ link: EmailLink }),
  Schema.Struct({ code: Schema.String }),
  Schema.Struct({
    things: Schema.Array(Schema.Struct({ title: Schema.String, detail: optional(Schema.String) })),
  }),
  Schema.Struct({ table: Schema.Array(EmailRow), total: optional(EmailRow) }),
  Schema.Struct({ facts: Schema.Array(EmailRow) }),
]);

export const OutgoingEmailSchema: Schema.Codec<OutgoingEmail> = Schema.Struct({
  id: Schema.String,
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

/**
 * A new Runtime also reads the releases that an older version of Pakshi stored, so a key that comes
 * later must be optional.
 */
export const SiteDefinitionSchema: Schema.Codec<SiteDefinition> = Schema.Struct({
  // First, so that a release from another time is refused for its format and not for a detail.
  format: Schema.Int.check(
    Schema.makeFilter((format) => refuseFormat(format, acceptedFormats) ?? true),
  ),
  name: Name,
  timeZone: Name,
  languages: Schema.NonEmptyArray(Name),
  collections: Schema.Record(Name, Collection),
  email: optional(Schema.Struct({ from: Name, provider: optional(Schema.Literal("site")) })),
  accounts: optional(
    Schema.Struct({
      join: Schema.Literals(["anyone", "invited"]),
      signInWith: Schema.Array(Schema.Literals(["email", "google"])),
      fields: FieldsSchema,
    }),
  ),
  payments: optional(
    Schema.Struct({
      currencies: Schema.Record(Name, Name),
      providers: optional(Schema.Record(Name, PaymentProvider)),
      tax: optional(Schema.Struct({ name: Name, percent: Schema.Finite, number: Schema.String })),
    }),
  ),
  shop: optional(Schema.Struct({ deliverTo: Names, path: optional(Path), fields: FieldsSchema })),
  search: optional(Schema.Record(Name, Names)),
  pages: Schema.Struct({
    signIn: optional(Path),
    afterSignIn: optional(Path),
    account: optional(Path),
    payment: optional(Path),
    checkout: optional(Path),
    look: optional(
      Schema.Struct({
        accent: optional(Schema.String),
        background: optional(Schema.String),
        text: optional(Schema.String),
        font: optional(Schema.String),
        headingFont: optional(Schema.String),
        dark: optional(
          Schema.Struct({
            background: Schema.String,
            accent: optional(Schema.String),
            text: optional(Schema.String),
          }),
        ),
      }),
    ),
  }),
  look: optional(
    Schema.Struct({
      background: optional(Schema.String),
      foreground: optional(Schema.String),
      muted: optional(Schema.String),
      mutedForeground: optional(Schema.String),
      primary: optional(Schema.String),
      primaryForeground: optional(Schema.String),
      border: optional(Schema.String),
      radius: optional(Schema.String),
      font: optional(Schema.String),
      headingFont: optional(Schema.String),
    }),
  ),
  secrets: Names,
  texts: optional(SiteTextsSchema),
  permissions: optional(Schema.Record(Name, Name)),
  roles: optional(
    Schema.Record(Name, Schema.Struct({ label: Name, can: Schema.Array(PermissionSchema) })),
  ),
  extensionEvents: optional(
    Schema.Record(Name, Schema.Struct({ extension: Name, fields: FieldsSchema })),
  ),
  handlers: HandlersSchema,
});
