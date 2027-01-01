import { isDay } from "@repo/definition/time";
import { contract, operation, pageOf } from "@repo/module/contract";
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

/** What changes where an entry stands. `due` is a plan whose time came, and `over` the end of `offline`. */
export const StepTaken = Schema.Literals([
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
]);

/** Where an entry stands. Every call that changes one answers with it. */
export const EntryState = Schema.Struct({
  revision,
  /** Identifies the saved text across review and scheduling. Use revision for writes. */
  draftRevision: revision,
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
      timeZone: Schema.String,
      revision,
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
        revision,
        /** The name of a colleague. */
        by: Schema.String,
        /** Whether this person asked, and can take it back. */
        isYours: Schema.Boolean,
        at: Time,
        languages: Schema.Array(Schema.String),
      }),
      Schema.Struct({
        kind: Schema.Literal("sent_back"),
        revision,
        by: Schema.String,
        at: Time,
        note: Schema.String,
      }),
    ]),
  ),
  /** Who last changed where it stands, for somebody who had it open meanwhile. */
  lastStep: Schema.NullOr(
    Schema.Struct({
      did: StepTaken,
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
   * language and not in this one. `changedIn` is online in this language, and its own text there
   * says something else in the draft.
   */
  show: Schema.Union([
    Schema.Literals(["all", "draft", "review", "published", "changed", "scheduled"]),
    Schema.Struct({ missingIn: Schema.String }),
    Schema.Struct({ changedIn: Schema.String }),
  ]),
  ...listing,
});

/** An entry in a list. */
export const Listed = Schema.Struct({
  id: Schema.String,
  /** In another language if this one has none. Empty if nobody has written one yet. */
  title: Schema.String,
  /** The usual summary fields and those requested for the table. */
  values: Values,
  ...EntryState.fields,
});

/** What the list of deleted content takes. */
export const DeletedAsked = Schema.Struct({
  collection: Schema.String,
  language: Schema.String,
  limit: listing.limit,
  cursor: listing.cursor,
  total: listing.total,
});

export const content = contract("content", {
  operations: {
    list: operation({
      says: "Entries as their drafts are, also those that were never published.",
      input: {
        ...EntriesAsked.fields,
        /** Columns selected by staff, including ones outside the current defaults. */
        columns: Schema.optionalKey(Schema.Array(Schema.String)),
      },
      output: Schema.Struct({
        ...pageOf(Listed),
        titles: Titles,
      }),
      who: { staff: reading },
      reads: true,
    }),
    overview: operation({
      says: "Where all content stands that this person may read, without what a shop sells.",
      input: {},
      output: Schema.Struct({
        singles: Schema.Array(
          Schema.Struct({
            collection: Schema.String,
            /** `null` if nobody has saved it yet. */
            entry: Schema.NullOr(Listed),
          }),
        ),
        /** How many of each there are. One can be in several. */
        lists: Schema.Array(
          Schema.Struct({
            collection: Schema.String,
            online: Schema.Int,
            drafts: Schema.Int,
            changed: Schema.Int,
            review: Schema.Int,
            scheduled: Schema.Int,
          }),
        ),
        /** What visitors don't see as it is: at most 10, those that somebody asks about first. */
        waiting: Schema.Array(Schema.Struct({ collection: Schema.String, ...Listed.fields })),
      }),
      who: { staff: { can: "any staff" } },
      reads: true,
    }),
    /** A collection that lacks nothing isn't in it. Each list has at most 10. */
    translations: operation({
      says: "What visitors can't read in one language, by collection, and what each draft still needs.",
      input: { language: Schema.String },
      output: Schema.Array(
        Schema.Struct({
          collection: Schema.String,
          /** As `show: { changedIn }` in `content.list`. */
          changed: Schema.Struct({ items: Schema.Array(Listed), total: Schema.Int }),
          /** As `show: { missingIn }`. */
          missing: Schema.Struct({
            items: Schema.Array(
              Schema.Struct({
                ...Listed.fields,
                /** How many things are missing, as in `content.unfinished`. */
                unfinished: Schema.Int,
              }),
            ),
            total: Schema.Int,
          }),
        }),
      ),
      who: { staff: { can: "any staff" } },
      reads: true,
    }),
    open: operation({
      says: "An entry with its draft, where it stands, and every address that it has or had.",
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
        /**
         * For a collection whose pages can be below each other: the page above as its address has it,
         * and how many pages are below, at any depth.
         */
        tree: Schema.NullOr(
          Schema.Struct({ above: Schema.NullOr(Schema.String), below: Schema.Int }),
        ),
      }),
      who: { staff: reading },
      reads: true,
    }),
    /**
     * Nobody else sees it before it is published. An empty slug follows the title until the first
     * time that it is published.
     */
    save_draft: operation({
      says: "Saves what somebody wrote in one language, finished or not.",
      input: {
        ...entry,
        language: Schema.String,
        /** Only the fields that they changed. */
        values: Values,
        /** All of it, or `null` if they didn't change it. */
        seo: Schema.NullOr(Seo),
        /** Put back keeps the displaced draft even during one editing session. */
        isRestore: Schema.optionalKey(Schema.Boolean),
        /** `null` for a new entry. */
        revision: Schema.NullOr(revision),
      },
      output: EntryState,
      who: { staff: editing },
      thing: "entry",
      log: "draft",
      waits: true,
    }),
    /**
     * What isn't finished is refused with `problems`. `full` names the entries that are in the way,
     * and `duplicate` the entry that has the address.
     */
    publish: operation({
      says: "Shows the draft to visitors, in all of these languages or in none.",
      input: { ...entry, languages: Schema.Array(Schema.String), revision },
      output: EntryState,
      who: { staff: publishing },
      many: { ...many, inOrder: true },
      thing: "entry",
      waits: true,
    }),
    unpublish: operation({
      says: "Takes an entry off the site in these languages. The draft stays, and a plan for them ends.",
      input: { ...entry, languages: Schema.Array(Schema.String), revision },
      output: EntryState,
      who: { staff: publishing },
      many,
      thing: "entry",
    }),
    put_into: operation({
      says: "Puts an entry into something that one of its references names, such as a product into a category, or takes it out. Visitors see it at once if the entry has no other changes or scheduled publication and this person may publish. Otherwise it waits in the draft.",
      input: {
        ...entry,
        revision,
        /** The reference, which has several. */
        field: Schema.String,
        target: Schema.String,
        isIn: Schema.Boolean,
      },
      output: EntryState,
      who: { staff: editing },
      many: { ...many, inOrder: true },
      thing: "entry",
      waits: true,
    }),
    /** It must be finished now. Scheduling again replaces the time and the text. */
    schedule: operation({
      says: "Publishes the draft of now at that time, without what somebody changes until then.",
      input: { ...entry, languages: Schema.Array(Schema.String), at: Time, revision },
      output: EntryState,
      who: { staff: publishing },
      thing: "entry",
      waits: true,
    }),
    unschedule: operation({
      says: "Ends the plan to publish an entry. The draft stays as it is.",
      input: { ...entry, revision },
      output: EntryState,
      who: { staff: publishing },
      thing: "entry",
    }),
    /** `null` leaves it there after all. A plan to publish it stays, so it can come back later. */
    take_offline_at: operation({
      says: "Takes an entry off the site at that time, whatever is published until then.",
      input: { ...entry, revision, at: Schema.NullOr(Time) },
      output: EntryState,
      who: { staff: publishing },
      thing: "entry",
    }),
    set_published_at: operation({
      says: "Changes when an entry went online, as visitors and lists see it. Only for something that is online.",
      input: { ...entry, revision, at: Time },
      output: EntryState,
      who: { staff: publishing },
      thing: "entry",
    }),
    /** The draft must be finished there, and stays open for changes. */
    ask_review: operation({
      says: "Asks somebody who may publish an entry to do so in these languages.",
      input: { ...entry, languages: Schema.Array(Schema.String), revision },
      output: EntryState,
      who: { staff: editing },
      thing: "entry",
      waits: true,
    }),
    withdraw_review: operation({
      says: "Takes back the question for a review. Only for whoever asked, and for those who may publish.",
      input: { ...entry, revision },
      output: EntryState,
      who: { staff: editing },
      thing: "entry",
    }),
    /** Whoever asked reads the note on Home and at the entry. */
    send_back: operation({
      says: "Answers whoever asked for a review with what should change first.",
      input: { ...entry, revision, note: Schema.String },
      output: EntryState,
      who: { staff: publishing },
      thing: "entry",
    }),
    /**
     * Open it in a new tab. It works once and within 10 minutes. That browser then sees the draft
     * for an hour, also after later changes. It leaves out items, blocks and pictures that aren't
     * finished. If one of the entry's own fields is missing in this language, the call is refused
     * with `problems`, and an open preview stays as it was. Only a collection with a `path` has
     * this.
     */
    preview: operation({
      says: "An address that shows the draft on the site's own page, in one browser.",
      input: { ...entry, language: Schema.String },
      output: Schema.Struct({ url: Schema.String }),
      who: { staff: reading },
      log: "never",
    }),
    unfinished: operation({
      says: "What the draft still needs in this language before somebody can publish it.",
      input: { ...entry, language: Schema.String },
      output: Schema.Struct({
        /** Whether a preview shows the draft without that. Otherwise it stays as it was before. */
        isShown: Schema.Boolean,
        /** One sentence for each thing, such as "Text, Fact box, Lines: Please fill this in." */
        missing: Schema.Array(Schema.String),
        /** Where they are, such as "sections.2.title". */
        paths: Schema.Array(Schema.String),
      }),
      who: { staff: reading },
      reads: true,
    }),
    left_out: operation({
      says: "What the pages in other languages would leave out if somebody publishes the draft in these: a sentence for each item whose words aren't published there.",
      input: { ...entry, revision, languages: Schema.Array(Schema.String) },
      output: Schema.Array(Schema.String),
      who: { staff: reading },
      reads: true,
    }),
    /**
     * One for each time that it was published, for each draft that somebody replaced with an earlier
     * version, and for each draft that another person went on with, or the same one after an hour.
     * Drafts are kept for 30 days.
     */
    versions: operation({
      says: "The versions of an entry, the newest first and at most 50.",
      input: entry,
      output: Schema.Array(
        Schema.Struct({
          number: Schema.Int,
          revision,
          scheduled: Schema.NullOr(Schema.Struct({ at: Time, timeZone: Schema.String })),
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
      who: { staff: reading },
      reads: true,
    }),
    online: operation({
      says: "The shared fields and latest published text of each language currently online.",
      input: { ...entry, revision },
      output: Schema.Struct({
        languages: Schema.Array(
          Schema.Struct({
            ...DraftContent.languages.value.fields,
            /** The actions this person can run on this published translation. */
            actions: Schema.Array(Schema.String),
          }),
        ),
        titles: Titles,
      }),
      who: { staff: reading },
      reads: true,
    }),
    planned: operation({
      says: "The saved text scheduled to go online, in the chosen languages only.",
      input: { ...entry, revision },
      output: Schema.Struct(DraftContent),
      who: { staff: reading },
      reads: true,
    }),
    discard: operation({
      says: "Reverts shared fields and live translations to what visitors see. Other translations stay in the draft.",
      input: { ...entry, revision },
      output: Schema.Struct({
        state: EntryState,
        /** The version to restore to undo this discard. */
        undo: Schema.Int,
      }),
      who: { staff: editing },
      thing: "entry",
    }),
    open_version: operation({
      says: "What a version said, to compare it with the draft or with another one.",
      input: { ...entry, number: Schema.Int },
      output: Schema.Struct(DraftContent),
      who: { staff: reading },
      reads: true,
    }),
    /** What the draft said until then is in `content.versions` afterwards. */
    restore_version: operation({
      says: "Makes the draft what it was in a version. Visitors see it once somebody publishes it.",
      input: {
        ...entry,
        number: Schema.Int,
        revision,
        /** Only its own text. What all languages share stays, and so do the other languages. */
        language: Schema.optionalKey(Schema.String),
      },
      output: EntryState,
      who: { staff: editing },
      thing: "entry",
    }),
    /** The address that it has now is refused. */
    free_address: operation({
      says: "Lets other entries have an address that this one had before. Links to it then no longer lead here.",
      input: {
        ...entry,
        field: Schema.String,
        language: Schema.NullOr(Schema.String),
        slug: Schema.String,
      },
      output: Schema.Null,
      who: { staff: editing },
      thing: "entry",
    }),
    /**
     * The copies take what visitors see, if the entry is online and this person may publish.
     * Otherwise they take the draft.
     */
    before_repeat: operation({
      says: "What to know before `content.repeat`.",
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
      who: { staff: editing },
      reads: true,
    }),
    /**
     * `start` is the date that falls on `day` in a copy. The fields in `moving` move by as many
     * days. `full` names the first day that has no place. A copy whose ID is there already stays as
     * it is.
     */
    repeat: operation({
      says: "Copies an entry to other days, all of them or none.",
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
      who: { staff: editing },
      thing: "entry",
      waits: true,
    }),
    /**
     * `copy` is from `crypto.randomUUID()` and becomes the ID of the new entry. The same copy of the
     * same revision again makes no second one, and leaves what somebody has written in it since.
     */
    copy: operation({
      says: "Duplicates a draft as a new entry that nobody has published, with its translations and, for a product, its prices. What the site sets itself stays behind, and so do its address and what search engines get.",
      input: { ...entry, revision, copy: Schema.NonEmptyString },
      output: Schema.Struct({ id: Schema.String }),
      who: { staff: editing },
      thing: "copied_entry",
      recorded: "copy",
    }),
    /** `in_use` names what needs it. */
    delete: operation({
      says: "Takes an entry away from the site and the list. It is kept for 30 days.",
      input: { ...entry, revision },
      output: Schema.Null,
      who: { staff: editing },
      many,
      thing: "entry",
    }),
    list_deleted: operation({
      says: "The deleted entries of the last 30 days, the newest first.",
      input: DeletedAsked.fields,
      output: Schema.Struct(
        pageOf(Schema.Struct({ id: Schema.String, title: Schema.String, deletedAt: Time })),
      ),
      who: { staff: reading },
      reads: true,
    }),
    bring_back: operation({
      says: "Brings a deleted entry back as a draft.",
      input: entry,
      output: EntryState,
      who: { staff: editing },
      many: { list: "content.list_deleted" },
      thing: "entry",
    }),
    choices: operation({
      says: "The entries that a reference of this collection can point at, for whoever chooses one.",
      ...choosing,
      who: { staff: reading },
      reads: true,
    }),
    run_action: operation({
      says: "Runs one of the site's own buttons for an entry. It gets the entry as it is published in this language.",
      ...acting,
      input: { ...acting.input, revision: revisionSeen },
      who: { staff: reading },
      many,
      thing: "entry",
      waits: true,
    }),
  },
});
