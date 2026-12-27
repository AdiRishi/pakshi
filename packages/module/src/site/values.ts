declare const inside: unique symbol;
declare const insideNames: unique symbol;
/** Text with headings, links, lists and pictures. Show it with `<RichText value={...} />`. */
export interface RichTextValue<Blocks extends object = {}> {
  readonly [inside]?: Blocks;
  /** A text with blocks isn't a plain one, so that a component can't drop them without a word. */
  readonly [insideNames]?: keyof Blocks;
  readonly type: "rich-text";
  /** The same words without formatting, for feeds, search and descriptions. */
  readonly plain: string;
}

/** Formatted text that your code wrote with `markdown()` or `html()`. */
export interface WrittenText {
  readonly type: "rich-text";
  /** The same words without formatting. */
  readonly plain: string;
}

export interface ImageValue {
  readonly url: string;
  readonly alt: string;
  readonly width: number;
  readonly height: number;
  /** The point to keep in view when the picture is cut, from 0 to 1, from the left and from the top. */
  readonly focus: { readonly x: number; readonly y: number };
}

export interface FileValue {
  /**
   * A public file has an address for everybody. Any other asks each time whether whoever opens it may
   * read the record or the entry, so a handler can put it into an email to them. What `site.system`
   * reads in a page also opens for a day in that browser without this question.
   */
  readonly url: string;
  readonly name: string;
  readonly type: string;
  readonly bytes: number;
}

/** What was said in a video or a recording, and when. */
export interface TranscriptValue {
  /** Somebody says the line from the second `at` until the second `end`. */
  readonly lines: readonly {
    readonly at: number;
    readonly end: number;
    readonly text: string;
  }[];
  readonly plain: string;
  /** The subtitles as a file, for `<track kind="captions" src={...} />`. */
  readonly url: string;
}

/** Where somebody lives or a parcel goes. What they left out is an empty text. */
export interface Address {
  readonly name: string;
  /** The street and the number. */
  readonly line1: string;
  readonly line2: string;
  readonly city: string;
  /** A state, province or county, as its code where the country has codes: "RJ", "OR", "VIC". */
  readonly region: string;
  readonly postcode: string;
  /** Such as "IN". */
  readonly country: string;
  readonly phone: string;
  /** All of it as the post there writes it, with the name and the country, for a page or a label. */
  readonly lines: readonly string[];
}

/** What your code writes for an address. The country says what else it needs. */
export interface NewAddress extends Partial<Address> {
  readonly line1: string;
  readonly city: string;
  /** Its code, such as "IN" or "GB". */
  readonly country: string;
}

export interface PrivateLink {
  /** The secret part. Look the record up with it. */
  readonly token: string;
  /** The whole address, to put in an email. */
  readonly url: string;
}
