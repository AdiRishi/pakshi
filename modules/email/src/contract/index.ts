import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

const settings = { staff: { can: "settings.edit" } } as const;

/** One email in one language of the site. */
const which = { id: Schema.String, language: Schema.String };

const Place = Schema.Literals(["subject", "heading", "opening", "note", "button"]);
const optional = Schema.optionalKey(Schema.String);
/**
 * What staff say in each place. Pakshi says what isn't here. A value stands in it as `{number}`, by a
 * name from `values` of `show`.
 */
const Texts = Schema.Struct({
  subject: optional,
  heading: optional,
  opening: optional,
  note: optional,
  button: optional,
});

export const email = contract("email", {
  operations: {
    /** Answers once the email is saved. It goes out right after that. */
    send: operation({
      says: "Sends an email in the site's own words, to an address or to the staff.",
      input: {
        /** An address, or "staff". */
        to: Schema.String,
        subject: Schema.String,
        text: Schema.String,
        replyTo: Schema.NullOr(Schema.String),
        unsubscribe: Schema.NullOr(Schema.String),
        once: Schema.NullOr(Schema.NonEmptyString),
        secret: Schema.Boolean,
      },
      output: Schema.Void,
      who: { visitor: true },
      waits: true,
      log: "never",
    }),
    list: operation({
      says: "Every email that Pakshi sends to visitors of this site.",
      input: {},
      output: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          title: Schema.String,
          /** Where staff can put words of their own. */
          places: Schema.Array(Place),
          /** The languages in which they did. */
          changed: Schema.Array(Schema.String),
        }),
      ),
      who: settings,
      reads: true,
    }),
    show: operation({
      says: "One email as its reader gets it, with the sentences that staff can change.",
      input: {
        ...which,
        /** To look at words that aren't saved yet. Without it, those that are. */
        texts: Schema.optionalKey(Texts),
      },
      output: Schema.Struct({
        subject: Schema.String,
        /** A whole page. Show it in a frame of its own, without scripts. */
        html: Schema.String,
        /** The version without a design. */
        text: Schema.String,
        /** What staff say now. */
        texts: Texts,
        /** Where they said something with a value that this email has no more. Pakshi speaks there. */
        outdated: Schema.Array(Place),
        /** What Pakshi says there. It has no note. */
        pakshis: Texts,
        values: Schema.Array(
          Schema.Struct({
            /** As it stands in a text, such as "number". */
            name: Schema.String,
            /** As staff know it, such as "Number of the order". */
            label: Schema.String,
            /** What it is in this email. */
            example: Schema.String,
          }),
        ),
      }),
      who: settings,
      reads: true,
    }),
    change: operation({
      says: "Saves the words of the staff in one email. A place that is left out follows Pakshi.",
      input: { ...which, texts: Texts },
      output: Schema.Void,
      who: settings,
      thing: "email",
    }),
    send_to_myself: operation({
      says: "Sends whoever asks what `show` shows for the same input.",
      input: { ...which, texts: Schema.optionalKey(Texts) },
      output: Schema.Void,
      who: settings,
      waits: true,
      thing: "email",
    }),
    logo: operation({
      says: "The picture above the emails to visitors.",
      input: {},
      output: Schema.NullOr(
        Schema.Struct({
          id: Schema.String,
          url: Schema.String,
          width: Schema.Int,
          height: Schema.Int,
        }),
      ),
      who: settings,
      reads: true,
    }),
    set_logo: operation({
      says: "Puts an uploaded picture above the emails to visitors, or takes it away.",
      input: { file: Schema.NullOr(Schema.String) },
      output: Schema.Void,
      who: settings,
      thing: "email_logo",
    }),
  },
});
