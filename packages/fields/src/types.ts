/** Text for staff, or the same text in several languages. Studio falls back to `en`. */
export type Label = string | { readonly en: string; readonly [language: string]: string };

// Type aliases stay assignable to JSON, which interfaces are not.
export type FieldOptions = {
  /** Permanent storage key. Defaults to the field name. */
  readonly key?: string;
  readonly label?: Label;
  /** What staff read beside the field in a form. */
  readonly description?: Label;
  readonly required?: boolean;
  readonly unique?: boolean;
  /** Published collections only. Each language keeps its own value. */
  readonly localized?: boolean;
  /** Staff can read the field, but only site code can change it. */
  readonly readOnly?: boolean;
  /** Only site code uses the field. Studio and the staff API leave it out. Not for published collections. */
  readonly internal?: boolean;
};

type Default<Value> = {
  /** Used when a new record leaves the field out. A `datetime` is ISO 8601 text here. */
  readonly default?: Value;
};

/** The lowest and the highest value that the field accepts, from staff and from site code. */
type Range<Value> = { readonly min?: Value; readonly max?: Value };

/** How many characters the field accepts. Blank text in an optional field is always accepted. */
type Length = { readonly minLength?: number; readonly maxLength?: number };

export type Limits = Range<string | number> & Length;
export type Limit = keyof Limits;

export type ListItem =
  | { readonly type: "text" }
  | { readonly type: "integer" }
  | { readonly type: "number" }
  | { readonly type: "date" }
  | { readonly type: "datetime" }
  | { readonly type: "select"; readonly options: readonly [string, ...string[]] };

export type Field = FieldOptions &
  (
    | ({ readonly type: "text"; readonly multiline?: boolean } & Length & Default<string>)
    | ({ readonly type: "integer" } & Range<number> & Default<number>)
    | ({ readonly type: "number" } & Range<number> & Default<number>)
    | ({ readonly type: "boolean" } & Default<boolean>)
    | ({ readonly type: "date" } & Range<string> & Default<string>)
    /** Its limits are ISO 8601 text, like its default. */
    | ({ readonly type: "datetime" } & Range<string> & Default<string>)
    | ({
        readonly type: "select";
        readonly options: readonly [string, ...string[]];
        /** What staff read for an option. Without one, they read its name as words. */
        readonly optionLabels?: { readonly [option: string]: Label };
        /** What staff read while nothing is chosen, such as "Everyone". */
        readonly emptyLabel?: Label;
      } & Default<string>)
    /** A whole number of the currency's smallest unit, such as pence. */
    | ({ readonly type: "money"; readonly currency: string } & Range<number> & Default<number>)
    | { readonly type: "reference"; readonly collection: string; readonly many?: boolean }
    | { readonly type: "list"; readonly of: ListItem }
    | { readonly type: "group"; readonly fields: Fields }
    | { readonly type: "blocks"; readonly blocks: Readonly<Record<string, Fields>> }
    /** Without `accept`, it takes the images that pages can show: JPEG, PNG and WebP. */
    | {
        readonly type: "media";
        /** Types as in HTML, such as `application/pdf`. A star takes any, as for all audio files. */
        readonly accept?: readonly [string, ...string[]];
        /**
         * Only the site's code can hand the file out, with `site.media.readPrivate`. Otherwise it
         * is public while a published entry uses it.
         */
        readonly private?: boolean;
      }
    | { readonly type: "richText" }
  );

export type Fields = { readonly [name: string]: Field };

export type Value = string | number | boolean | null | readonly Value[] | Values;
export interface Values {
  readonly [name: string]: Value;
}

type RichTextMark =
  | { readonly type: "bold" | "italic" }
  /** Pakshi only saves `http`, `https`, `mailto` and `tel` links, and links within the site. */
  | { readonly type: "link"; readonly attrs: { readonly href: string } };

/** A part of a rich text, such as a paragraph or the words in it. */
export type RichTextNode =
  | { readonly type: "text"; readonly text: string; readonly marks?: readonly RichTextMark[] }
  | { readonly type: "hardBreak"; readonly marks?: readonly RichTextMark[] }
  | { readonly type: "horizontalRule" }
  | { readonly type: "paragraph"; readonly content?: readonly RichTextNode[] }
  | {
      readonly type: "heading";
      readonly attrs: { readonly level: 2 | 3 };
      readonly content?: readonly RichTextNode[];
    }
  | {
      readonly type: "blockquote" | "bulletList" | "listItem";
      readonly content: readonly RichTextNode[];
    }
  | {
      readonly type: "orderedList";
      readonly attrs?: { readonly start: number; readonly type?: null };
      readonly content: readonly RichTextNode[];
    };

/** The value of a `richText` field. */
export type RichText = { readonly type: "doc"; readonly content: readonly RichTextNode[] };

export type Problem = "required" | "invalid" | "unique" | "reference" | "media" | Limit;
export type Problems = Readonly<Record<string, string>>;
