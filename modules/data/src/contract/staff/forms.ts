import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

/** By language of the site. One that isn't here has the words of the first one. */
const inLanguages = <Words extends Schema.Top>(words: Words) => Schema.Record(Schema.String, words);

/** What staff decide about a form, instead of the site. */
export const FormSettings = Schema.Struct({
  /**
   * Who gets an email about each answer: "staff" for those who want these emails and may read the
   * form, some addresses, or nobody if there are none. `null` for whoever the site names.
   */
  notify: Schema.NullOr(Schema.Union([Schema.Literal("staff"), Schema.Array(Schema.String)])),
  /** What a visitor reads after they have sent it. Without it, the page says what the site has. */
  thanks: inLanguages(Schema.String),
  /** The form reply staff wrote. Inactive while the form names a site message. */
  reply: inLanguages(Schema.Struct({ subject: Schema.String, text: Schema.String })),
});

const revision = Schema.NullOr(Schema.String);
const settings = { can: "settings.edit" } as const;

export const forms = contract("forms", {
  operations: {
    /** Its questions are in `records.questions`. */
    settings: operation({
      says: "Who hears about a form, and what it says to visitors.",
      input: { collection: Schema.String },
      output: Schema.Struct({
        ...FormSettings.fields,
        /** `null` while staff have changed nothing. */
        revision,
        /** Whom the site names. */
        sitesNotify: Schema.Union([Schema.Literal("staff"), Schema.Array(Schema.String)]),
        /** Without `email` in the definition nobody gets any. */
        sendsEmails: Schema.Boolean,
        /** The question that asks for the visitor's address, or `null` if none does. */
        repliesTo: Schema.NullOr(Schema.String),
        /** The active message in Emails. When null, staff control the reply here. */
        siteReply: Schema.NullOr(Schema.Struct({ id: Schema.String, title: Schema.String })),
        /** What can stand in the reply, as `{name}`. */
        values: Schema.Array(Schema.Struct({ name: Schema.String, label: Schema.String })),
        /** What stands in the reply, such as "{name}", and isn't in the form any more. Visitors read the reply without it. */
        stray: Schema.Array(Schema.String),
      }),
      who: { staff: settings },
      reads: true,
    }),
    /** `condition` if somebody else has changed it since. */
    save_settings: operation({
      says: "Replaces all that staff decided about a form.",
      input: { collection: Schema.String, ...FormSettings.fields, revision },
      output: Schema.Struct({ revision: Schema.String }),
      who: { staff: settings },
      thing: "form",
    }),
  },
});
