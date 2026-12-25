import * as Schema from "effect/Schema";

/** Milliseconds since 1970. Dates inside `values` have their wire form, `{ $date }`. */
export const Time = Schema.Int;

/**
 * Values by the name of their field, in wire form. A picture that was uploaded with `files.*` goes in
 * as `{ $image: { id, alt } }`, where `alt` belongs to this place and not to the file, and any other
 * file as `{ $stored: { id } }`. A transcript goes in as a subtitle file, or as
 * `{ $lines: [{ at, end, text }] }` with the seconds from which until which each line is said. What comes out can go in
 * again, except for a private link, `{ $link }`. That one belongs to Pakshi, and its `url` is a path
 * on the site.
 */
export const Values = Schema.Record(Schema.String, Schema.Json);

/** As in `site.data`, such as `{ status: "waiting", evening: { gte: "2027-03-01" } }`. */
export const Filter = Schema.Record(Schema.String, Schema.Json);

/** What every list takes. */
export const listing = {
  /** Words to look for in the short texts. `null` for all. */
  search: Schema.NullOr(Schema.String),
  /** With the names in `filters` of the collection. `{}` for all. */
  where: Filter,
  /** With the names in `filters`. `[]` is the newest first. */
  orderBy: Schema.Array(Schema.Tuple([Schema.String, Schema.Literals(["asc", "desc"])])),
  /** From 1 to 100. */
  limit: Schema.Int,
  /** `nextCursor` of the page before. `null` for the first page. */
  cursor: Schema.NullOr(Schema.String),
};
export const nextCursor = Schema.NullOr(Schema.String);

/**
 * What to show instead of the IDs in references. An entry that is gone isn't in it. The collection
 * can be one that this person doesn't see otherwise.
 */
export const Titles = Schema.Array(
  Schema.Struct({ collection: Schema.String, id: Schema.String, title: Schema.String }),
);

/** The entries that a reference can point at, for a field where somebody chooses one. */
export const choosing = {
  input: {
    /** The collection that has the reference. */
    collection: Schema.String,
    /** The collection that it points at, from `to` of the field. */
    to: Schema.String,
    /** The language of the titles. */
    language: Schema.String,
    search: Schema.NullOr(Schema.String),
  },
  /** At most 50, the newest first. */
  output: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
};

/** One of the site's own buttons. The refusal `condition` says why the site didn't do it. */
export const acting = {
  input: {
    collection: Schema.String,
    id: Schema.String,
    /** From `actions` of the collection. */
    action: Schema.String,
    /** The language that they are looking at. */
    language: Schema.String,
    /** What they filled in, by the fields in `input` of the action. */
    input: Values,
  },
  output: Schema.Struct({
    /** What the site tells them. */
    message: Schema.NullOr(Schema.String),
  }),
};
