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

export interface ImageValue {
  readonly url: string;
  readonly alt: string;
  readonly width: number;
  readonly height: number;
  /** The point to keep in view when the picture is cut, from 0 to 1, from the left and from the top. */
  readonly focus: { readonly x: number; readonly y: number };
}

export interface FileValue {
  /** Public files have a lasting address. For the rest, it works for one hour in this visitor's browser. */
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

export interface PrivateLink {
  /** The secret part. Look the record up with it. */
  readonly token: string;
  /** The whole address, to put in an email. */
  readonly url: string;
}
