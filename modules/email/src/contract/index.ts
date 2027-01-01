import {
  EmailDraftPartSchema,
  EmailRecipientSchema,
  EmailValues,
  SiteEmailPartSchema,
} from "@repo/definition/schema";
import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

const settings = { staff: { can: "settings.edit" } } as const;

/** One email, in the language of whoever looks. */
const about = {
  id: Schema.String,
  title: Schema.String,
  /** When it goes out, as a sentence. */
  when: Schema.String,
};

const Place = Schema.Literals(["subject", "heading", "opening", "note", "button"]);
const optional = Schema.optionalKey(Schema.String);
/**
 * What staff say in each place. A value stands in it as `{number}`, by a name from `values` of
 * `open`.
 */
const Texts = Schema.Struct({
  subject: optional,
  heading: optional,
  opening: optional,
  note: optional,
  button: optional,
});

const Change = Schema.optionalKey(
  Schema.Struct({
    /** The words of the staff that stood there, or `null` for Pakshi's. */
    from: Schema.NullOr(Schema.String),
    /** An empty text, and the same words as Pakshi's, follow Pakshi. */
    to: Schema.String,
  }),
);

/** An email in one language of the site. */
const templateDraft = {
  id: Schema.String,
  language: Schema.String,
  /** Defaults to the first fictional example. Only preview can use "latest". */
  example: Schema.optionalKey(Schema.String),
  /** Draft fields replace saved words. Omit a field to keep it or use an empty string to restore its default. */
  texts: Schema.optionalKey(Texts),
};

const preview = {
  subject: Schema.String,
  /** A whole page. Show it in a frame of its own, without scripts. */
  html: Schema.String,
  /** The version without a design. */
  text: Schema.String,
};

export const SubmittedEmail = Schema.Struct(preview);

const uuid = Schema.String.check(Schema.isUUID());
const DraftRevision = Schema.Struct({ id: uuid, revision: uuid });
const audienceRequest = {
  ...DraftRevision.fields,
  audience: Schema.String,
  input: Schema.JsonObject,
};
const comparison = Schema.String.check(Schema.isPattern(/^[a-f0-9-]{36}\.[a-f0-9]{64}$/u));
const draftPosition = { updatedAt: Schema.Int, id: uuid };
const draftMetadata = {
  ...DraftRevision.fields,
  updatedAt: Schema.Int,
  createdBy: Schema.String,
  updatedBy: Schema.String,
};
const draftHeading = { language: Schema.String, subject: Schema.String };
const DraftDocument = Schema.Struct({
  ...draftHeading,
  parts: Schema.Array(EmailDraftPartSchema).check(Schema.isMaxLength(100)),
});
export const SavedDraft = Schema.Struct({ ...draftMetadata, document: DraftDocument });
export const DraftSummary = Schema.Struct({ ...draftMetadata, ...draftHeading });

const position = { queuedAt: Schema.Int, sequence: Schema.Int };
const selection = {
  /** A template revision. */
  id: optional,
  communication: optional,
  tests: Schema.optionalKey(Schema.Boolean),
  /** Only refusals, failures and uncertain outcomes. */
  problems: Schema.optionalKey(Schema.Boolean),
};

export const DeliveryRecord = Schema.Struct({
  ...position,
  communication: Schema.String,
  id: Schema.String,
  template: Schema.NullOr(Schema.String),
  language: Schema.NullOr(Schema.String),
  test: Schema.Boolean,
  updatedAt: Schema.Int,
  attempts: Schema.Int,
  trouble: Schema.NullOr(Schema.Literals(["sender", "reader", "service"])),
  state: Schema.Literals([
    "queued",
    "captured",
    "accepted",
    "refused",
    "retrying",
    "failed",
    "skipped",
    "uncertain",
  ]),
});

export const DeliveryCount = Schema.Struct({
  state: DeliveryRecord.fields.state,
  count: Schema.Int,
});

export const email = contract("email", {
  operations: {
    /** Answers once the email is saved. It goes out right after that. */
    send: operation({
      says: "Sends an email in the site's own words, to an address or to the staff.",
      input: {
        /** An address, or staff who have a permission and chose to receive emails. */
        to: EmailRecipientSchema,
        subject: Schema.String,
        parts: Schema.Array(SiteEmailPartSchema),
        replyTo: Schema.NullOr(Schema.String),
        unsubscribe: Schema.NullOr(Schema.String),
        once: Schema.NullOr(Schema.NonEmptyString),
        secret: Schema.Boolean,
      },
      output: Schema.Void,
      waits: true,
      thing: "sent_email",
    }),
    send_named: operation({
      says: "Sends a named email once for this event, in the chosen language.",
      input: {
        to: EmailRecipientSchema,
        message: Schema.NonEmptyString,
        language: Schema.String,
        values: EmailValues,
        actionUrl: optional,
        once: Schema.NonEmptyString,
        replyTo: Schema.NullOr(Schema.String),
        unsubscribe: Schema.NullOr(Schema.String),
      },
      output: Schema.Void,
      waits: true,
      thing: "sent_email",
    }),
    history: operation({
      says: "Up to 100 deliveries, newest first. Acceptance does not confirm receipt.",
      input: {
        ...selection,
        /** The last delivery on the preceding page. */
        before: Schema.optionalKey(Schema.Struct(position)),
      },
      output: Schema.Array(DeliveryRecord),
      who: settings,
      reads: true,
    }),
    summary: operation({
      says: "The number of deliveries in each current state across all matching pages.",
      input: selection,
      output: Schema.Array(DeliveryCount),
      who: settings,
      reads: true,
    }),
    source: operation({
      says: "The source record of a delivery, or null if it is unavailable to this reader.",
      input: { delivery: Schema.String },
      output: Schema.NullOr(Schema.Struct({ collection: Schema.String, id: Schema.String })),
      who: settings,
      reads: true,
    }),
    copy: operation({
      says: "The private copy of the most recent attempt, subject to expiry and current record access.",
      input: { delivery: Schema.String },
      output: Schema.Union([
        Schema.Struct({
          state: Schema.Literal("available"),
          expiresAt: Schema.Int,
          omitted: Schema.Boolean,
          message: SubmittedEmail,
        }),
        Schema.Struct({
          state: Schema.Literals(["expired", "disabled", "sensitive", "writing", "unavailable"]),
        }),
      ]),
      who: { staff: { can: "settings.email_copies" } },
      reads: true,
    }),
    standing: operation({
      says: "Whether the emails of the site go out, and how the last one went.",
      input: {},
      output: Schema.Struct({
        /**
         * `ready` means the service accepted the last email. `uncertain` means it may have accepted it.
         * `unverified` means the sender address was rejected. `refused` covers other refusals.
         * `unused` means no result yet with the current `email.from`, also if the host sends from the same address as before. `missing` means no provider is configured.
         * `pretend` means all messages stay in the simulator.
         */
        state: Schema.Literals([
          "ready",
          "unverified",
          "refused",
          "uncertain",
          "unused",
          "missing",
          "pretend",
        ]),
        /** The address that they come from. `null` for a site that sends none. */
        from: Schema.NullOr(Schema.String),
        /** In milliseconds since 1970. `null` if none has gone out with the current `email.from`. */
        lastSentAt: Schema.NullOr(Schema.Int),
        /** Why the last one didn't, unless that is about its reader. */
        why: Schema.NullOr(Schema.String),
      }),
      who: settings,
      reads: true,
    }),
    list: operation({
      says: "Every email that Pakshi sends to visitors of this site.",
      input: {},
      output: Schema.Array(
        Schema.Struct({
          ...about,
          editable: Schema.Boolean,
          languages: Schema.Array(Schema.String),
          /** The languages in which staff say something themselves. */
          changed: Schema.Array(Schema.String),
        }),
      ),
      who: settings,
      reads: true,
    }),
    open: operation({
      says: "One email with its sentences in each language it supports, for somebody who changes them.",
      input: { id: Schema.String },
      output: Schema.Struct({
        ...about,
        examples: Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })),
        /** Where staff can put words of their own. None for an email with a code. */
        places: Schema.Array(Place),
        /** What can stand in a text, as `{number}`. */
        values: Schema.Array(
          Schema.Struct({
            /** Such as "number". */
            name: Schema.String,
            /** As staff know it, such as "Number of the order". */
            label: Schema.String,
          }),
        ),
        languages: Schema.Array(
          Schema.Struct({
            language: Schema.String,
            /** What staff say. A place that isn't here follows Pakshi. */
            texts: Texts,
            /** Where they said something with a value that this email has no more. Pakshi speaks there. */
            outdated: Schema.Array(Place),
            /** What Pakshi says there. It has no note. */
            pakshis: Texts,
          }),
        ),
      }),
      who: settings,
      reads: true,
    }),
    preview: operation({
      says: "One email as its reader gets it.",
      input: templateDraft,
      output: Schema.Struct({
        ...preview,
        /** Whether it is the last one that somebody got, or made up. */
        isReal: Schema.Boolean,
      }),
      who: settings,
      reads: true,
    }),
    drafts: operation({
      says: "Up to 100 shared one-off drafts with preview subjects, most recently edited first.",
      input: { before: Schema.optionalKey(Schema.Struct(draftPosition)) },
      output: Schema.Array(DraftSummary),
      who: settings,
      reads: true,
    }),
    open_draft: operation({
      says: "Opens the saved document with the revision needed to change or discard it.",
      input: { id: uuid },
      output: SavedDraft,
      who: settings,
      reads: true,
    }),
    save_draft: operation({
      says: "Creates a shared draft or replaces the revision that staff opened. Saved pictures cannot be replaced or deleted in Media. The draft can be unfinished.",
      input: {
        /** Use null to create. A changed or discarded revision gives `condition`. */
        expected: Schema.NullOr(DraftRevision),
        document: DraftDocument,
      },
      output: DraftRevision,
      who: settings,
      thing: "email_draft",
    }),
    discard_draft: operation({
      says: "Discards a shared draft only if the revision still matches.",
      input: DraftRevision.fields,
      output: Schema.Void,
      who: settings,
      thing: "email_draft",
    }),
    preview_draft: operation({
      says: "Shows a one-off email without saving or sending it. Each picture needs a description.",
      input: DraftDocument.fields,
      output: Schema.Struct(preview),
      who: settings,
      reads: true,
    }),
    preview_audience: operation({
      says: "Counts recipients for a saved draft. Each preview gives a fresh comparison for one send.",
      input: audienceRequest,
      output: Schema.Struct({
        counts: Schema.Struct({
          eligible: Schema.Int,
          missing: Schema.Int,
          invalid: Schema.Int,
          excluded: Schema.Int,
          duplicate: Schema.Int,
        }),
        comparison,
      }),
      who: settings,
      reads: true,
      waits: true,
    }),
    send_draft: operation({
      says: "Accepts a saved draft for delivery to the reviewed audience. Retry the same request for the original communication. A changed or empty audience gives `condition`.",
      input: { ...audienceRequest, comparison },
      output: Schema.Struct({ communication: uuid }),
      who: settings,
      waits: true,
      // The approval transaction logs only the first acceptance.
      log: "never",
    }),
    test_draft: operation({
      says: "Queues a test of this saved revision for the staff member who asks. A changed or discarded revision gives `condition`.",
      input: DraftRevision.fields,
      output: Schema.Void,
      who: settings,
      waits: true,
      thing: "email_draft_test",
    }),
    change: operation({
      says: "Saves the words of the staff in one email. It refuses with `condition` if one of these places has changed since.",
      input: {
        id: Schema.String,
        /** By language. A place that isn't here stays as it is. */
        texts: Schema.Record(
          Schema.String,
          Schema.Struct({
            subject: Change,
            heading: Change,
            opening: Change,
            note: Change,
            button: Change,
          }),
        ),
      },
      output: Schema.Void,
      who: settings,
      thing: "email",
    }),
    send_to_myself: operation({
      says: "Sends whoever asks what `preview` shows for the same input.",
      input: templateDraft,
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
