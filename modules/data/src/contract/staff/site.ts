import {
  FieldsSchema,
  JoinSchema,
  PermissionSchema,
  RecordsViewSchema,
  StudioMenuEntry,
  StudioMenuItem,
  StudioReplacement,
} from "@repo/definition/schema";
import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { choosing, Filter, RecordControls } from "./shared.ts";

const Collection = Schema.Struct({
  /** Its name in every call. That of an extension's collection is `<extension>/<name>`. */
  name: Schema.String,
  label: Schema.String,
  /**
   * `content` and `single` have drafts and languages, and use the calls `content.*`. A single has
   * one entry, whose ID is the collection's name. `records` and `form` use the calls `records.*`.
   */
  made: Schema.Literals(["content", "single", "records", "form"]),
  /**
   * In the order of the site. One that this person can't change has `staff: "read"`, and `changeNeeds` says
   * what it would take. `labelOf(name, field)` from `@repo/definition` is what to call one. A
   * form with questions from staff has one more field, `answers`, with the question beside each
   * answer.
   */
  fields: FieldsSchema,
  /** The page of an entry, such as "/$language/news/$slug". Without one there is no preview. */
  path: Schema.NullOr(Schema.String),
  /** Its records belong to accounts. A new one needs `accountId` among its values. */
  owned: Schema.Boolean,
  /** Shows a field only while others have these values. What was typed in it stays. */
  showIf: Schema.Record(Schema.String, Filter),
  /** The field that names an entry, or `null` if none can. */
  title: Schema.NullOr(Schema.String),
  /** The fields that fit into a list, the most useful first. */
  columns: Schema.Array(Schema.String),
  /** What `where` and `orderBy` can use, also `createdAt`, `updatedAt` and `publishedAt`. */
  filters: Schema.Array(Schema.String),
  /** The records that wait for staff, as the site describes them. `null` if it doesn't. */
  todo: Schema.NullOr(Filter),
  /** The collection views in Studio. The first one opens. */
  views: Schema.Array(RecordsViewSchema),
  /** Date pairs whose end is the first unoccupied day. */
  exclusiveEnds: Schema.optionalKey(Schema.Array(Schema.Tuple([Schema.String, Schema.String]))),
  /** Everybody reads its records once staff have approved them. */
  moderated: Schema.Boolean,
  /** The reference that selects the assignment. Set it on creation and leave it fixed on edits. */
  staffScope: Schema.optionalKey(Schema.String),
  /** For navigation and bulk tools on scoped collections. Check each record's `can` before offering a change. */
  canOnSome: Schema.optionalKey(RecordControls),
  /** Collection-wide rights. For scoped creation, ask `records.choices` with `forCreate`. */
  can: Schema.Struct({
    create: Schema.Boolean,
    change: Schema.Boolean,
    delete: Schema.Boolean,
    /** Staff can ask questions of their own in this form. */
    changeQuestions: Schema.Boolean,
    /** Put it on the website, change it there and take it off. Of records, approve them or send them back. */
    publish: Schema.Boolean,
  }),
  /** Button definitions. Each record lists the names this person may press on it. */
  actions: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      label: Schema.String,
      /** What they must agree to first. */
      confirm: Schema.NullOr(Schema.String),
      /** It gives money back, so it asks for a code from their authenticator app. */
      needsCode: Schema.Boolean,
      /** What they fill in first. */
      input: FieldsSchema,
    }),
  ),
});

export const studio = contract("studio", {
  operations: {
    audience_choices: operation({
      says: "Titles that this sender can choose for a reference in an email audience.",
      input: {
        audience: Schema.String,
        to: Schema.String,
        language: Schema.String,
        search: Schema.NullOr(Schema.String),
      },
      output: choosing.output,
      who: { staff: { can: "settings.edit" } },
      reads: true,
    }),
    page: operation({
      says: "The code of one of the site's pages, for Studio's sandbox.",
      input: { name: Schema.String },
      output: Schema.String,
      who: { staff: { can: "any staff" } },
      reads: true,
    }),
    /**
     * What isn't theirs, or is hidden from staff, isn't there.
     */
    open: operation({
      says: "What the site has for this person, once when Studio opens.",
      input: {},
      output: Schema.Struct({
        name: Schema.String,
        /** Where visitors open the site, such as "https://millstreet.example". */
        address: Schema.String,
        timeZone: Schema.String,
        /** The first is the one that everything falls back to. */
        languages: Schema.NonEmptyArray(Schema.String),
        collections: Schema.Array(Collection),
        /** Audiences available to this sender, with the fields to fill in before preview. */
        audiences: Schema.optionalKey(
          Schema.Array(
            Schema.Struct({
              name: Schema.String,
              label: Schema.String,
              input: FieldsSchema,
            }),
          ),
        ),
        /** `null` with neither accounts nor a shop, or if this person can't see people. */
        accounts: Schema.NullOr(
          Schema.Struct({
            /**
             * `invited` lets nobody in whom staff or the site's code didn't add. `null` for a shop
             * where nobody can sign in, whose people are those who have bought.
             */
            join: Schema.NullOr(JoinSchema),
            /**
             * What the site keeps about each person besides a name and an email address. The person
             * can't change a field with `visitor: "read"`, and staff can.
             */
            fields: FieldsSchema,
            /** Which of the name and the phone number everybody has to give. */
            required: Schema.Array(Schema.Literals(["name", "phone"])),
            /** Those of them that `where` of `accounts.list` can use. */
            filters: Schema.Array(Schema.String),
            /** Somebody can have a membership, which ends when they are deleted. */
            hasMemberships: Schema.Boolean,
            /** What `access.give` can open something in, of the collections that this person sees. */
            opens: Schema.Array(
              Schema.Struct({
                collection: Schema.String,
                label: Schema.String,
              }),
            ),
          }),
        ),
        /** The site takes money, and this person sees amounts. */
        payments: Schema.Boolean,
        /** Those that its payments can have, for whoever sees them. */
        currencies: Schema.Array(Schema.String),
        /** Its payments have a tax, so each gets an invoice. */
        invoices: Schema.Boolean,
        /** The site tells other services something, and this person can say where they are. */
        webhooks: Schema.Boolean,
        /** What the site takes on every payment, if this person sees amounts. */
        tax: Schema.NullOr(Schema.Struct({ name: Schema.String, percent: Schema.Finite })),
        /** `null` without a shop. The currency and the countries are the only ones that it has. */
        shop: Schema.NullOr(
          Schema.Struct({
            currency: Schema.String,
            deliverTo: Schema.Array(Schema.String),
            hasCouriers: Schema.Boolean,
          }),
        ),
        /** Those that staff arrange, if this person sees the website. */
        menus: Schema.Array(Schema.Struct({ name: Schema.String, label: Schema.String })),
        /** Those that this person may see. */
        reports: Schema.Array(
          Schema.Struct({
            name: Schema.String,
            label: Schema.String,
            help: Schema.NullOr(Schema.String),
            /** What somebody has to have to see it. */
            needs: Schema.Array(PermissionSchema),
            columns: FieldsSchema,
          }),
        ),
        pages: Schema.Array(
          Schema.Struct({
            name: Schema.String,
            needs: Schema.Array(PermissionSchema),
            label: Schema.Union([
              Schema.String,
              Schema.Struct({ en: Schema.String, fr: Schema.String }),
            ]),
          }),
        ),
        tiles: Schema.Array(Schema.Struct({ name: Schema.String, label: Schema.String })),
        /** What this business calls the pages of Studio, for those that it names. */
        names: Schema.Record(Schema.String, Schema.String),
        /** The menu as the site has it, with what this person may see. `null` for Studio's own. */
        menu: Schema.NullOr(Schema.Array(StudioMenuEntry)),
        /** Where a visit without a direct link starts. `null` for Home. */
        opensOn: Schema.NullOr(StudioMenuItem),
        replace: Schema.Array(StudioReplacement),
      }),
      who: { staff: { can: "any staff" } },
      reads: true,
    }),
  },
});
