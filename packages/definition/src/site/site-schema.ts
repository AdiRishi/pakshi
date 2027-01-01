import * as Schema from "effect/Schema";

import { FieldsSchema } from "../fields/fields-schema.ts";
import { May, Name, Names, Path, PermissionSchema, structOf } from "../shared-schema.ts";
import type { SiteTexts } from "../texts/said.ts";
import type { SiteCourier } from "../wire/courier.ts";
import type { EmailDefaults, SiteEmailMessage } from "../wire/email.ts";
import type { SiteInvoiceProvider } from "../wire/invoice-provider.ts";
import type { SitePaymentProvider } from "../wire/payment-provider.ts";
import type { SiteTaxProvider } from "../wire/tax-provider.ts";
import type { Json } from "../wire/wire.ts";
import { acceptedFormats, refuseFormat } from "./format.ts";
import type { Join } from "./join.ts";
import type { SiteLook } from "./look.ts";
import { searchIndexes } from "./search.ts";
import { studioPages, type StudioPage } from "./studio-pages.ts";

const optional = Schema.optionalKey;

/** Under our own name for JSON, so that a package without Effect can name every type here. */
const AnyJson: Schema.Codec<Json> = Schema.Json;

/** A filter as the site wrote it, with its dates and amounts in wire form. */
export const Where = Schema.Record(Schema.String, AnyJson);

export const CapacityRule = Schema.Struct({
  /** What the site calls it, in `left("bus")` and in a refusal. */
  name: optional(Name),
  /** A number, or one reference and the number field there. */
  max: Schema.Union([Schema.Int, Schema.Record(Name, Name)]),
  per: optional(Names),
  during: optional(Schema.Tuple([Name, Name])),
  counts: optional(Name),
  /** Which ones take a place. Without it, every one does. */
  where: optional(Where),
});

/** The ways staff can see a collection in Studio. */
export const RecordsViewSchema = Schema.Union([
  Schema.Literal("table"),
  Schema.Struct({ table: Names }),
  /** A column for each option of this field. */
  Schema.Struct({ board: Name }),
  /** The field with the day or the time, or one for the beginning and one for the end. */
  Schema.Struct({ calendar: Schema.Union([Name, Schema.Tuple([Name, Name])]) }),
]);

export const JoinSchema: Schema.Codec<Join> = Schema.Union([
  Schema.Literals(["anyone", "invited", "app"]),
  Schema.Struct({ domains: Schema.NonEmptyArray(Name) }),
]);

export const Collection = Schema.Struct({
  made: Schema.Literals(["content", "single", "records", "form"]),
  fields: FieldsSchema,
  label: optional(Schema.String),
  path: optional(Path),
  showIf: optional(Schema.Record(Name, Where)),
  capacity: optional(Schema.Array(CapacityRule)),
  unique: optional(Schema.Array(Names)),
  indexes: optional(Schema.Array(Names)),
  owned: optional(Schema.Boolean),
  /**
   * For one with `owned`, what happens when the account is deleted. "delete": the records go.
   * "keep": they stay without an owner. "refuse": the account stays while it has one.
   * "refuseIfUsed": the records go, and the account stays only while something still needs one.
   */
  whenAccountDeleted: optional(Schema.Literals(["delete", "keep", "refuse", "refuseIfUsed"])),
  /** Fields that name an account. That person reads the record too, and doesn't write it. */
  readers: optional(Names),
  /**
   * Everybody reads a record once staff have approved it, and a later change waits too. The fields in
   * `except` change at once.
   */
  moderated: optional(Schema.Union([Schema.Boolean, Schema.Struct({ except: Names })])),
  staff: optional(May),
  staffScope: optional(Name),
  /** Which records staff still have to do something with. */
  todo: optional(Where),
  /** The first one opens. A table is always there, and the last one if it isn't named. */
  views: optional(Schema.Array(RecordsViewSchema)),
  /** How long a record is kept after it was made, as in "1 year". Then it is deleted for good. */
  retain: optional(Schema.String),
  turnstile: optional(Schema.Boolean),
  staffQuestions: optional(Schema.Boolean),
  /** "staff", or the addresses that hear about each new entry of a form. */
  notify: optional(Schema.Union([Schema.Literal("staff"), Names])),
  /** A form's automatic reply, by name in email.messages. */
  reply: optional(Name),
});

/** One text for every language, or one for each. */
export const MenuLabel = Schema.Union([Schema.String, Schema.Record(Name, Schema.String)]);
const menuPage = {
  /** A collection made with `single()` that has a path. */
  page: Name,
  /** Without it, the title of the page. */
  label: optional(MenuLabel),
};
const menuPath = {
  /** As in "/$language/news". */
  path: Path,
  label: MenuLabel,
};
/** A menu has two levels. `checkMenus` refuses a third one with a sentence that says so. */
const tooDeep = { items: optional(Schema.Array(AnyJson)) };
export const MenuLinkDefinition = Schema.Union([
  Schema.Struct({ ...menuPage, ...tooDeep }),
  Schema.Struct({ ...menuPath, ...tooDeep }),
]);
const below = optional(Schema.Array(MenuLinkDefinition));
export const MenuEntryDefinition = Schema.Union([
  Schema.Struct({ ...menuPage, items: below }),
  Schema.Struct({ ...menuPath, items: below }),
  Schema.Struct({ label: MenuLabel, items: Schema.Array(MenuLinkDefinition) }),
]);
const StudioScreen = Schema.Union([
  Schema.Literals(studioPages),
  Schema.Struct({ collection: Name }),
]);
export const StudioReplacement = Schema.Struct({ screen: StudioScreen, page: Name });
export const StudioMenuItem = Schema.Union([
  ...StudioScreen.members,
  Schema.Struct({ report: Name }),
  Schema.Struct({ page: Name }),
]);
export const StudioMenuEntry = Schema.Union([
  StudioMenuItem,
  Schema.Struct({ group: Name, items: Schema.Array(StudioMenuItem) }),
]);
const StudioMenu = Schema.Array(StudioMenuEntry);
export const StudioSchema = Schema.Struct({
  menu: optional(StudioMenu),
  replace: optional(Schema.Array(StudioReplacement)),
  byRole: optional(
    Schema.Record(
      Name,
      Schema.Struct({
        opensOn: optional(StudioMenuItem),
        menu: optional(StudioMenu),
      }),
    ),
  ),
  /** What this business calls the pages, as in `{ people: "Students" }`. */
  names: optional(
    Schema.Struct({
      orders: optional(Name),
      products: optional(Name),
      categories: optional(Name),
      stock: optional(Name),
      priceLists: optional(Name),
      promotions: optional(Name),
      people: optional(Name),
      payments: optional(Name),
      content: optional(Name),
      media: optional(Name),
      menus: optional(Name),
      translations: optional(Name),
      oldAddresses: optional(Name),
      visits: optional(Name),
    } satisfies { readonly [P in StudioPage]: Schema.Top }),
  ),
});

const Menu = Schema.Struct({
  label: Name,
  /** What is in it until staff change it for the first time. */
  default: optional(Schema.Array(MenuEntryDefinition)),
});

const Needs = Schema.Union([
  Schema.Literal("any staff"),
  PermissionSchema,
  Schema.Array(PermissionSchema),
]);

const audience = {
  name: Name,
  label: Name,
  needs: Needs,
  input: FieldsSchema,
};
const Audience = Schema.Union([
  Schema.Struct({ ...audience, kind: Schema.Literal("collection"), collection: Name, to: Name }),
  Schema.Struct({
    ...audience,
    kind: Schema.Literal("custom"),
    collection: optional(Schema.Never),
    to: optional(Schema.Never),
  }),
]);

/**
 * What the site's code does when something happens. The site runs it, and only its name is here. An
 * extension's own handlers are in the same lists, with its id and a slash before the name.
 */
export const Handlers = Schema.Struct({
  /** Such as "payment.paid". Several can hear one event, and each has a name for staff. */
  events: Schema.Array(Schema.Struct({ event: Name, name: Name })),
  jobs: Schema.Array(Schema.Struct({ name: Name, cron: Name })),
  actions: Schema.Array(
    Schema.Struct({
      collection: Name,
      name: Name,
      label: Schema.String,
      confirm: optional(Schema.String),
      when: optional(Where),
      /** What staff need on top of seeing the record with the button. */
      needs: Needs,
      input: FieldsSchema,
    }),
  ),
  audiences: optional(Schema.Array(Audience)),
  reports: Schema.Array(
    Schema.Struct({
      name: Name,
      label: Schema.String,
      help: optional(Schema.String),
      /** Who sees it. */
      needs: Needs,
      columns: FieldsSchema,
    }),
  ),
  /** The collections for which the site has a rule that can refuse what somebody saves. */
  checks: optional(Names),
  /** Incoming messages that this build can handle. */
  webhooks: optional(Names),
  pages: optional(
    Schema.Array(
      Schema.Struct({
        name: Name,
        label: Schema.Union([Name, Schema.Struct({ en: Name, fr: Name })]),
        needs: Needs,
      }),
    ),
  ),
  /** Numbers on the first page of Studio. */
  tiles: optional(Schema.Array(Schema.Struct({ name: Name, label: Schema.String, needs: Needs }))),
  workflows: Schema.Array(Schema.Struct({ name: Name, input: FieldsSchema })),
});

const ByName = Schema.Record(Name, Schema.String);
export const EmailValues = Schema.Record(Name, Schema.Union([Schema.String, Schema.Finite]));
const EmailMessage = structOf<SiteEmailMessage>()({
  title: Name,
  when: Name,
  revision: Schema.Int.check(Schema.isGreaterThan(0)),
  example: EmailValues,
  optional: optional(Names),
  action: optional(Schema.Struct({ labels: Schema.Record(Name, Name), exampleUrl: Name })),
  layout: optional(
    Schema.Array(
      Schema.Union([
        Schema.Literals(["heading", "opening", "note", "button"]),
        Schema.Struct({ facts: Schema.NonEmptyArray(Name) }),
        Schema.Struct({ table: Names, total: Name }),
      ]),
    ),
  ),
  editable: Schema.Array(Schema.Literals(["subject", "heading", "opening", "note"])),
  defaults: Schema.Record(
    Name,
    structOf<EmailDefaults>()({
      subject: Name,
      heading: Name,
      opening: Name,
      note: optional(Schema.String),
      facts: Schema.Record(Name, Name),
    }),
  ),
});
const ByCurrency = Schema.Record(Name, Schema.Int);
const PaymentProvider = structOf<SitePaymentProvider>()({
  title: Name,
  secrets: ByName,
  account: Name,
  testKeys: optional(Schema.Struct({ secret: Name, begins: Name })),
  least: optional(ByCurrency),
  renewals: optional(
    structOf<NonNullable<SitePaymentProvider["renewals"]>>()({
      most: optional(ByCurrency),
      savesForNothing: Schema.Boolean,
      takesHours: Schema.Finite,
    }),
  ),
  refunds: Schema.Boolean,
  history: Schema.Boolean,
  notices: optional(Schema.Struct({ thanks: Schema.String })),
});

const TaxProvider = structOf<SiteTaxProvider>()({
  title: Name,
  secrets: ByName,
  recording: optional(Schema.Literal(true)),
});

const Courier = structOf<SiteCourier>()({
  title: Name,
  secrets: ByName,
  cancels: Schema.Boolean,
  follows: Schema.Boolean,
  notices: Schema.Boolean,
});

const Look = structOf<SiteLook>()({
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
});

// SAFETY: `checkTexts` says in sentences what is wrong with them, before a release is prepared. A
// schema would refuse the same with an error that nobody can use.
export const SiteTextsSchema = Schema.Record(Name, Schema.Json) as Schema.Codec<SiteTexts>;

/**
 * Everything that Pakshi needs to know about a site, as data. A release is one of these. A new
 * Runtime also reads the releases that an older version of Pakshi stored, so a key that comes later
 * must be optional.
 */
export const SiteDefinitionSchema = Schema.Struct({
  /**
   * `siteFormat` of the version of Pakshi that built it. It is first, so that a release from another
   * time is refused for its format and not for a detail.
   */
  format: Schema.Int.check(
    Schema.makeFilter((format) => refuseFormat(format, acceptedFormats) ?? true),
  ),
  name: Name,
  timeZone: Name,
  turnstile: optional(Schema.Boolean),
  turnstileActions: optional(Names),
  analytics: optional(
    Schema.Struct({
      identity: optional(Schema.Literal("consent")),
      campaigns: optional(Names),
      targets: optional(Names),
      events: optional(Schema.Record(Name, Schema.Record(Name, Names))),
    }),
  ),
  languages: Schema.NonEmptyArray(Name),
  /** The site's own collections by name, and those of an extension as `<extension's id>/<name>`. */
  collections: Schema.Record(Name, Collection),
  email: optional(
    Schema.Struct({
      from: Name,
      archiveDays: optional(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100_000_000 })),
      ),
      messages: optional(Schema.Record(Name, EmailMessage)),
      /** "site" when the site brings a provider, which runs there as `provider:email.send`. */
      provider: optional(Schema.Literal("site")),
    }),
  ),
  accounts: optional(
    Schema.Struct({
      join: JoinSchema,
      signInWith: Schema.Array(Schema.Literals(["email", "google"])),
      /** What everybody has to give of the details that Pakshi keeps for each person. */
      required: optional(Schema.Array(Schema.Literals(["name", "phone"]))),
      fields: FieldsSchema,
    }),
  ),
  payments: optional(
    Schema.Struct({
      /** Who collects each currency, by a name in `paymentCompanies` or in `providers`. */
      currencies: Schema.Record(Name, Name),
      /** The field of `accounts` that says in which of them somebody gets prices. */
      currencyFrom: optional(Name),
      /** Those by other authors. Each runs in the site, as `provider:payments.<name>`. */
      providers: optional(Schema.Record(Name, PaymentProvider)),
      invoiceProvider: optional(
        structOf<SiteInvoiceProvider>()({ id: Name, title: Name, secrets: ByName }),
      ),
      tax: optional(Schema.Struct({ name: Name, percent: Schema.Finite })),
    }),
  ),
  shop: optional(
    Schema.Struct({
      deliverTo: Names,
      returns: optional(
        Schema.Struct({
          reasons: Names.check(Schema.isMinLength(1)),
          days: Schema.Int.check(Schema.isGreaterThan(0)),
          automatic: optional(Schema.Boolean),
          deliveredOnly: optional(Schema.Boolean),
          excludedSkus: optional(Names),
          shipping: Schema.Array(
            Schema.Struct({
              name: Name,
              instructions: Name,
              deduction: optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
            }),
          ).check(Schema.isMinLength(1)),
        }),
      ),
      path: optional(Path),
      fields: FieldsSchema,
      /** Those that the site brings. Each runs there, as `provider:courier.<name>`. */
      couriers: optional(Schema.Record(Name, Courier)),
      taxProviders: optional(Schema.Record(Name, TaxProvider)),
    }),
  ),
  search: optional(
    Schema.Record(Name, Schema.Union([Names, Schema.Record(Name, Schema.Literals(searchIndexes))])),
  ),
  menus: optional(Schema.Record(Name, Menu)),
  studio: optional(StudioSchema),
  pages: Schema.Struct({
    signIn: optional(Path),
    /** Where somebody starts who signs in without coming from a page of the site. */
    afterSignIn: optional(Path),
    account: optional(Path),
    payment: optional(Path),
    checkout: optional(Path),
    /** Where buyers see their order, and where every email about it leads. */
    order: optional(Path),
    /** Of these pages, so that they look like the rest of the site. */
    look: optional(
      Schema.Struct({
        /** As in "#1d4ed8". */
        accent: optional(Schema.String),
        background: optional(Schema.String),
        text: optional(Schema.String),
        /** The path of a file on the site, or names as CSS has them. */
        font: optional(Schema.String),
        headingFont: optional(Schema.String),
        /** For visitors who prefer dark pages. */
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
  /**
   * What the site's stylesheet says about its colours, letters and corners, in values that a mail
   * program knows. The build reads them.
   */
  look: optional(Look),
  secrets: Names,
  /** The site's own sentences in place of Pakshi's, from `src/texts`. The build puts them here. */
  texts: optional(SiteTextsSchema),
  /** Each extension declares its own local permission names under its permanent ID. */
  extensions: optional(
    Schema.Array(Schema.Struct({ id: Name, permissions: Schema.Record(Name, Name) })),
  ),
  /** What staff may do beyond Pakshi's own permissions, each with the sentence that an owner reads. */
  permissions: optional(Schema.Record(Name, Name)),
  /** The site's own roles to start with. An owner changes them in Studio. */
  roles: optional(
    Schema.Record(Name, Schema.Struct({ label: Name, can: Schema.Array(PermissionSchema) })),
  ),
  /**
   * The events that the site's own code and its extensions send, with what each carries. Those of an
   * extension have the name that the site gave it in front, such as "seats.sold".
   */
  events: optional(
    Schema.Record(Name, Schema.Struct({ extension: optional(Name), fields: FieldsSchema })),
  ),
  /** The services that hear about these events, each by a name. Staff say where one is. */
  webhooks: optional(Schema.Record(Name, Schema.Struct({ events: Schema.Array(Name) }))),
  /** The modules by other authors, under the names that the site gave them. */
  modules: optional(
    Schema.Record(
      Name,
      Schema.Struct({
        id: Name,
        /** Where the build finds its part for the Runtime. */
        package: Name,
        /** What the site chose. Only the module itself knows what it means. */
        options: AnyJson,
        /** Staff permissions under the permanent module ID, with their labels for role editors. */
        permissions: optional(Schema.Record(Name, Name)),
      }),
    ),
  ),
  handlers: Handlers,
});
