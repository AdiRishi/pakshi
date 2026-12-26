import { isDay } from "@repo/definition/values";
import { call, pageOf } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { acting, choosing, listing, Time, Titles, Values } from "./shared.ts";

const reading = { can: { collection: "read" } } as const;
const editing = { can: { collection: "edit" } } as const;
const publishing = { can: { collection: "publish" } } as const;

/** All that `content.list` finds can be chosen. */
const many = { list: "content.list", version: "revision" } as const;

const entry = {
  collection: Schema.String,
  /** The collection's name for a single. For a new entry, `crypto.randomUUID()`. */
  id: Schema.String,
};

/**
 * The one that you last got for this entry. If somebody has changed it since, the call is refused
 * with `condition` and nothing is saved. Open the entry again then, and compare.
 */
const revision = Schema.String;
/** The same. Without it, a colleague's change doesn't matter. */
const revisionSeen = Schema.optionalKey(revision);

/** Where an entry stands. Every call that changes one answers with it. */
export const EntryState = Schema.Struct({
  revision,
  /** Where visitors see it now. It is empty for a draft. */
  published: Schema.Array(
    Schema.Struct({
      language: Schema.String,
      /** A full address, or `null` if the collection has no pages. */
      page: Schema.NullOr(Schema.String),
    }),
  ),
  /** The published languages whose draft says something else than what visitors see. */
  changed: Schema.Array(Schema.String),
  /**
   * Those of them with a text of their own that visitors don't see yet. The others only differ in
   * what all languages share, and that goes out with any of them.
   */
  rewritten: Schema.Array(Schema.String),
  /** The published languages that leave an item out, because its words aren't published there yet. */
  lacking: Schema.Array(Schema.String),
  scheduled: Schema.NullOr(
    Schema.Struct({
      at: Time,
      languages: Schema.Array(Schema.String),
      /** Who planned it. */
      by: Schema.NullOr(Schema.String),
      /** Whether the draft has changed since. Those changes don't go online then. */
      isOld: Schema.Boolean,
    }),
  ),
  /** When it goes offline by itself, in every language, and who chose that. */
  offline: Schema.NullOr(Schema.Struct({ at: Time, by: Schema.NullOr(Schema.String) })),
  /** What lists sort by, for something that is online. */
  publishedAt: Schema.NullOr(Time),
  /**
   * `asked`: somebody who may not publish it asks for that. `sent_back`: whoever may has said why
   * not yet. It ends when the entry goes online or is planned.
   */
  review: Schema.NullOr(
    Schema.Union([
      Schema.Struct({
        kind: Schema.Literal("asked"),
        /** The name of a colleague. */
        by: Schema.String,
        /** Whether this person asked, and can take it back. */
        isYours: Schema.Boolean,
        at: Time,
        languages: Schema.Array(Schema.String),
      }),
      Schema.Struct({
        kind: Schema.Literal("sent_back"),
        by: Schema.String,
        at: Time,
        note: Schema.String,
      }),
    ]),
  ),
  /** Who last changed where it stands, for somebody who had it open meanwhile. */
  lastStep: Schema.NullOr(
    Schema.Struct({
      /** `due` for a plan whose time came, and `over` for the end of `offline`. */
      did: Schema.Literals([
        "publish",
        "due",
        "unpublish",
        "over",
        "schedule",
        "unschedule",
        "replace_picture",
        "replace_file",
        "change_picture",
        "change_file",
      ]),
      /** The name of a colleague, or `null` if nobody pressed a button. */
      by: Schema.NullOr(Schema.String),
      isYours: Schema.Boolean,
      at: Time,
    }),
  ),
  /** Why Pakshi couldn't publish it when its time came. It stays until somebody publishes it. */
  problem: Schema.NullOr(Schema.String),
  updatedAt: Time,
  /** The name of a colleague. */
  updatedBy: Schema.NullOr(Schema.String),
});

/** `null` where staff wrote nothing. */
const Seo = Schema.Struct({
  title: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
  /** `{ $image }`, as in `values`. */
  image: Schema.NullOr(Schema.Json),
});

/** What a draft says. */
const DraftContent = {
  /** Every language of the site. */
  languages: Schema.Array(
    Schema.Struct({
      language: Schema.String,
      /**
       * All fields. One that isn't `translated` has the same value in every language, and saving
       * it in one language changes it in all.
       */
      values: Values,
      seo: Seo,
      /** What search engines get where staff wrote nothing. */
      seoFromEntry: Seo,
    }),
  ),
  titles: Titles,
};

/** A year of weeks. */
export const mostCopies = 52;

/** What the list of content takes. */
export const EntriesAsked = Schema.Struct({
  collection: Schema.String,
  /** The language of the titles, the values and the filters. */
  language: Schema.String,
  /**
   * `changed` has changes that visitors don't see yet. A scheduled one can also be published.
   * In `review`, somebody asks for it to be published. `missingIn` has what visitors see in another
   * language and not in this one.
   */
  show: Schema.Union([
    Schema.Literals(["all", "draft", "review", "published", "changed", "scheduled"]),
    Schema.Struct({ missingIn: Schema.String }),
  ]),
  ...listing,
});

/** What the list of deleted content takes. */
export const DeletedAsked = Schema.Struct({
  collection: Schema.String,
  language: Schema.String,
  limit: listing.limit,
  cursor: listing.cursor,
  total: listing.total,
});

export const contentCalls = [
  /** Entries as their drafts are, also those that were never published. */
  call("content.list", {
    input: EntriesAsked.fields,
    output: Schema.Struct({
      ...pageOf(
        Schema.Struct({
          id: Schema.String,
          /** In another language if this one has none. Empty if nobody has written one yet. */
          title: Schema.String,
          /** Only the fields in `columns` of the collection. */
          values: Values,
          ...EntryState.fields,
        }),
      ),
      titles: Titles,
    }),
    staff: reading,
    reads: true,
  }),
  call("content.open", {
    input: entry,
    output: Schema.Struct({
      /** What the library says that the pictures here show, by their ID and then by language. */
      described: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.String)),
      /** `null` for a single that nobody has saved yet. Save it with the revision `null`. */
      state: Schema.NullOr(EntryState),
      ...DraftContent,
      /** Every address that it has or had, the newest first. An old one still leads to its page. */
      addresses: Schema.Array(
        Schema.Struct({
          field: Schema.String,
          /** `null` for an address that all languages share. */
          language: Schema.NullOr(Schema.String),
          slug: Schema.String,
          isCurrent: Schema.Boolean,
        }),
      ),
      /** The names of the actions that fit it as it is published. */
      actions: Schema.Array(Schema.String),
    }),
    staff: reading,
    reads: true,
  }),
  /**
   * Saves what somebody wrote in one language, finished or not. Nobody else sees it before it is
   * published. An empty slug follows the title until the first time that it is published.
   */
  call("content.save_draft", {
    input: {
      ...entry,
      language: Schema.String,
      /** Only the fields that they changed. */
      values: Values,
      /** All of it, or `null` if they didn't change it. */
      seo: Schema.NullOr(Seo),
      /** `null` for a new entry. */
      revision: Schema.NullOr(revision),
    },
    output: EntryState,
    staff: editing,
    thing: "entry",
    log: "draft",
  }),
  /**
   * Shows the draft to visitors, in all of these languages or in none. What isn't finished is
   * refused with `problems`. `full` names the entries that are in the way, and `duplicate` the entry
   * that has the address.
   */
  call("content.publish", {
    input: { ...entry, languages: Schema.Array(Schema.String), revision },
    output: EntryState,
    staff: publishing,
    many,
    thing: "entry",
  }),
  /** Takes it off the site in these languages. The draft stays, and a plan for them ends. */
  call("content.unpublish", {
    input: { ...entry, languages: Schema.Array(Schema.String), revision: revisionSeen },
    output: EntryState,
    staff: publishing,
    many,
    thing: "entry",
  }),
  /**
   * Publishes the draft of now at that time, without what somebody changes until then. It must be
   * finished now. Scheduling again replaces the time and the text.
   */
  call("content.schedule", {
    input: { ...entry, languages: Schema.Array(Schema.String), at: Time, revision },
    output: EntryState,
    staff: publishing,
    thing: "entry",
  }),
  call("content.unschedule", {
    input: entry,
    output: EntryState,
    staff: publishing,
    thing: "entry",
  }),
  /**
   * Takes it off the site at that time, whatever is published until then. `null` leaves it there
   * after all. A plan to publish it stays, so it can come back later.
   */
  call("content.take_offline_at", {
    input: { ...entry, at: Schema.NullOr(Time) },
    output: EntryState,
    staff: publishing,
    thing: "entry",
  }),
  /** Changes when it went online, as visitors and lists see it. Only for something that is online. */
  call("content.set_published_at", {
    input: { ...entry, at: Time },
    output: EntryState,
    staff: publishing,
    thing: "entry",
  }),
  /**
   * Asks somebody who may publish it to do so in these languages. The draft must be finished there,
   * and stays open for changes.
   */
  call("content.ask_review", {
    input: { ...entry, languages: Schema.Array(Schema.String), revision },
    output: EntryState,
    staff: editing,
    thing: "entry",
  }),
  /** Only for whoever asked, and for those who may publish. */
  call("content.withdraw_review", {
    input: entry,
    output: EntryState,
    staff: editing,
    thing: "entry",
  }),
  /** Answers with what should change first. Whoever asked reads the note on Home and at the entry. */
  call("content.send_back", {
    input: { ...entry, note: Schema.String },
    output: EntryState,
    staff: publishing,
    thing: "entry",
  }),
  /**
   * An address that shows the draft on the site's own page, in one browser. Open it in a new tab.
   * It works once and within 10 minutes. That browser then sees the draft for an hour, also after
   * later changes. It leaves out items, blocks and pictures that aren't finished. If one of the
   * entry's own fields is missing in this language, the call is refused with `problems`, and an open
   * preview stays as it was. Only a collection with a `path` has this.
   */
  call("content.preview", {
    input: { ...entry, language: Schema.String },
    output: Schema.Struct({ url: Schema.String }),
    staff: reading,
    log: "never",
  }),
  /** What the draft still needs in this language before somebody can publish it. */
  call("content.unfinished", {
    input: { ...entry, language: Schema.String },
    output: Schema.Struct({
      /** Whether a preview shows the draft without that. Otherwise it stays as it was before. */
      isShown: Schema.Boolean,
      /** One sentence for each thing, such as "Text, Fact box, Lines: Please fill this in." */
      missing: Schema.Array(Schema.String),
      /** Where they are, such as "sections.2.title". */
      paths: Schema.Array(Schema.String),
    }),
    staff: reading,
    reads: true,
  }),
  /**
   * What the pages in other languages would leave out if somebody publishes the draft in these: a
   * sentence for each item whose words aren't published there.
   */
  call("content.left_out", {
    input: { ...entry, languages: Schema.Array(Schema.String) },
    output: Schema.Array(Schema.String),
    staff: reading,
    reads: true,
  }),
  /**
   * The newest first, at most 50: each time that it was published, each draft that somebody replaced
   * with an earlier version, and each draft that another person went on with, or the same one after
   * an hour. Drafts are kept for 30 days.
   */
  call("content.versions", {
    input: entry,
    output: Schema.Array(
      Schema.Struct({
        number: Schema.Int,
        /** What the entry was called then. */
        title: Schema.String,
        languages: Schema.Array(Schema.String),
        at: Time,
        by: Schema.NullOr(Schema.String),
        /** `false` for a draft that visitors never saw. */
        isPublished: Schema.Boolean,
        /** Whether it went online by itself. `by` is then who planned it. */
        wasPlanned: Schema.Boolean,
      }),
    ),
    staff: reading,
    reads: true,
  }),
  /** What that version said, to compare it with the draft or with another one. */
  call("content.open_version", {
    input: { ...entry, number: Schema.Int },
    output: Schema.Struct(DraftContent),
    staff: reading,
    reads: true,
  }),
  /**
   * Makes the draft what it was in that version. Visitors see it once somebody publishes it. What the
   * draft said until then is in `content.versions` afterwards.
   */
  call("content.restore_version", {
    input: { ...entry, number: Schema.Int, revision },
    output: EntryState,
    staff: editing,
    thing: "entry",
  }),
  /**
   * Lets other entries have an address that this one had before. Links to it then no longer lead
   * here. The address that it has now is refused.
   */
  call("content.free_address", {
    input: {
      ...entry,
      field: Schema.String,
      language: Schema.NullOr(Schema.String),
      slug: Schema.String,
    },
    output: Schema.Null,
    staff: editing,
    thing: "entry",
  }),
  /**
   * What to know before `content.repeat`. The copies take what visitors see, if the entry is online
   * and this person may publish. Otherwise they take the draft.
   */
  call("content.before_repeat", {
    input: entry,
    output: Schema.Struct({
      revision,
      /** Where the copies go online. It is empty if they become drafts. */
      online: Schema.Array(Schema.String),
      /** How many copies can be made at once. */
      most: Schema.Int,
      /** Whether the draft says something that the copies don't get, because nobody published it. */
      leavesOut: Schema.Boolean,
      /** The dates that the copies start from, by field. */
      dates: Values,
    }),
    staff: editing,
    reads: true,
  }),
  /**
   * Copies it to other days, all of them or none. `start` is the date that falls on `day` in a copy.
   * The fields in `moving` move by as many days. `full` names the first day that
   * has no place. A copy whose ID is there already stays as it is.
   */
  call("content.repeat", {
    input: {
      ...entry,
      revision,
      start: Schema.String,
      moving: Schema.Array(Schema.String),
      copies: Schema.Array(
        Schema.Struct({
          /** From `crypto.randomUUID()`. */
          id: Schema.NonEmptyString,
          /** Such as "2027-03-01". */
          day: Schema.String.check(Schema.makeFilter(isDay)),
        }),
      ).check(Schema.isMinLength(1), Schema.isMaxLength(mostCopies)),
    },
    output: Schema.Null,
    staff: editing,
    thing: "entry",
  }),
  /** Takes it away from the site and the list. It is kept for 30 days. `in_use` names what needs it. */
  call("content.delete", {
    input: { ...entry, revision },
    output: Schema.Null,
    staff: editing,
    many,
    thing: "entry",
  }),
  /** The deleted ones of the last 30 days, the newest first. */
  call("content.list_deleted", {
    input: DeletedAsked.fields,
    output: Schema.Struct(
      pageOf(Schema.Struct({ id: Schema.String, title: Schema.String, deletedAt: Time })),
    ),
    staff: reading,
    reads: true,
  }),
  /** It comes back as a draft. */
  call("content.bring_back", {
    input: entry,
    output: EntryState,
    staff: editing,
    many: { list: "content.list_deleted" },
    thing: "entry",
  }),
  call("content.choices", { ...choosing, staff: reading, reads: true }),
  /** It gets the entry as it is published in this language. */
  call("content.run_action", {
    ...acting,
    input: { ...acting.input, revision: revisionSeen },
    staff: reading,
    many,
    thing: "entry",
  }),
] as const;
