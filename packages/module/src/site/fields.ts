import {
  type Permission,
  type FieldDefinition,
  type Fields as FieldDefinitions,
  type May,
} from "@repo/definition";
import { type Json, wireMoney, type WireText } from "@repo/definition/wire";

import type { Problem } from "./advice.ts";
import type { Without } from "./field-values.ts";
import type { BlockValues } from "./field-values.ts";
import type { Currency, Money } from "./money.ts";
import { otherNames } from "./other-names.ts";
import type {
  Address,
  FileValue,
  ImageValue,
  NewAddress,
  PrivateLink,
  RichTextValue,
  TranscriptValue,
  WrittenText,
} from "./values.ts";

declare const value: unique symbol;
declare const input: unique symbol;

export interface Field<
  Kind extends string = string,
  Value = unknown,
  Input = Value,
  Optional extends boolean = boolean,
  HasDefault extends boolean = boolean,
  Private extends boolean = boolean,
  Staff extends May = May,
  Visitor extends May = May,
  ChangeNeeds extends Permission = Permission,
> {
  readonly kind: Kind;
  readonly optional: Optional;
  readonly hasDefault: HasDefault;
  readonly private: Private;
  readonly staff: Staff;
  readonly visitor: Visitor;
  readonly changeNeeds?: ChangeNeeds;
  readonly [value]?: Value;
  readonly [input]?: Input;
}
/** Leaves the flags out. With them, TypeScript would infer `boolean` for `optional: true` inside a nested field. */
export type Fields = { readonly [name: string]: { readonly kind: string } };

/** The names of the fields with this `visitor`. */
export type KeptAs<V extends "read" | "hidden", F extends Fields> = keyof {
  [K in keyof F as F[K] extends { readonly visitor: V } ? K : never]: true;
};

export interface ListField<
  F extends Fields,
  O extends boolean = boolean,
  P extends boolean = boolean,
  S extends May = May,
  V extends May = May,
> extends Field<"list", unknown, unknown, O, false, P, S, V> {
  readonly fields: F;
}
export interface GroupField<
  F extends Fields,
  O extends boolean = boolean,
  P extends boolean = boolean,
  S extends May = May,
  V extends May = May,
> extends Field<"group", unknown, unknown, O, false, P, S, V> {
  readonly fields: F;
}
export interface BlocksField<
  B extends Record<string, Fields>,
  O extends boolean = boolean,
  P extends boolean = boolean,
  S extends May = May,
  V extends May = May,
> extends Field<"blocks", unknown, unknown, O, false, P, S, V> {
  readonly types: B;
}
export interface ReferenceField<
  To extends string = string,
  Many extends boolean = boolean,
  O extends boolean = boolean,
  S extends May = May,
  V extends May = May,
  N extends Permission = Permission,
> extends Field<
  "reference",
  Many extends true ? readonly string[] : string,
  Many extends true ? readonly string[] : string,
  O,
  false,
  false,
  S,
  V,
  N
> {
  readonly to: To;
  readonly many: Many;
}

/** The fields of a block, or with what staff read for it: `{ label: "Quote", fields: { ... } }`. */
type Block = Fields | LabelledBlock;
interface LabelledBlock {
  /** What staff read in Studio. Made from the name if you leave it out. */
  readonly label: string;
  /** Keep the original type and add a new key with its own fields, e.g. `version: { of: "banner", number: 2 }`. Studio inserts the latest version and edits older ones in place. */
  readonly version?: { readonly of: string; readonly number: number };
  readonly fields: Fields;
}
/** The fields of each block, however it was written. */
type FieldsOfBlocks<B extends Record<string, Block>> = {
  readonly [K in keyof B]: B[K] extends { label: string; fields: infer F extends Fields }
    ? F
    : B[K] extends Fields
      ? B[K]
      : never;
};

interface Named {
  /** What staff read in Studio. Made from the name if you leave it out. */
  label?: string;
  /**
   * The name that this field had when the site first went online with it. Its values stay with it,
   * without a copy. Keep this line as long as the field is there.
   */
  renamedFrom?: string;
}
interface Common<
  O extends boolean,
  P extends boolean,
  S extends May,
  V extends May,
  N extends Permission = Permission,
> extends Named {
  help?: string;
  /** Every field is required unless you say `optional: true`. An empty one reads as `null`. */
  optional?: O;
  /**
   * In a collection: what staff may do with this field in Studio. The default is "edit". With "read"
   * they see it and only your code changes it. With "hidden" Studio never gets it. Where staff can
   * add a record, a field that they can't fill in needs a default or `optional: true`.
   */
  staff?: S;
  /**
   * In `accounts`: what the person may do with this field themselves. The default is "edit": they
   * fill it in when they join, and change it on their account page. With "read" they see it there,
   * and only staff and your code set it, such as the partner that they belong to. With "hidden" they
   * are never shown it. A required field they can't fill in needs a default unless staff supply it
   * on an invitation-only site. A field with `changeNeeds` always needs a default or `optional: true`.
   *
   * In a `form()`, "hidden" keeps the field for staff and for your code. A value for it that comes from a
   * visitor is refused.
   */
  visitor?: V;
  /**
   * For a field of an account that gives somebody power on your pages, such as a role: only staff with
   * this may change it. Only an owner has "staff.edit". It holds for your buttons too, and the person can't
   * change it either, as with `visitor: "read"`.
   */
  changeNeeds?: N;
  /**
   * For what visitors may not see until your code says so, such as a paid video. Reads leave the
   * field out until you pass `withPrivate: true`.
   */
  private?: P;
}
type Has<D> = [D] extends [never] ? false : true;
type CurrenciesOf<W> = W extends readonly (infer C)[] ? C : W;
/** Whether each language has its own value, and the default of a text as it was written. */
interface InLanguages<T extends boolean, D = never> {
  readonly translated: T;
  readonly startsAs: D;
}

type ProblemsInText<F> = {
  readonly [
    N in keyof F as F[N] extends { private: true } | { kind: "reference" } | { translated: true }
      ? N
      : never
  ]: F[N] extends { private: true }
    ? Problem<"A block in a text can't have a private field, because the text goes to the page as a whole. Make a private field beside it.">
    : F[N] extends { translated: true }
      ? Problem<"A text goes to a language as a whole, with its blocks. Set translated: true on the field.richText.">
      : Problem<"include doesn't reach into a text. Make the reference a field beside it.">;
};

/** What a field is called elsewhere. */
const elsewhere = {
  string: "Use field.text().",
  email: 'Use field.text({ format: "email" }).',
  url: 'Use field.text({ format: "url" }).',
  enum: 'Use field.select({ options: ["a", "b"] }).',
  markdown: "Use field.richText(). Your code writes it with markdown().",
  html: "Use field.richText(). Your code writes it with html().",
  location: "Use field.address(), or two field.number() for a point on a map.",
  relation: 'Use field.reference({ to: "collection" }), in a field called like courseId.',
  array: "Use field.list({ fields: { ... } }), or field.select({ options, many: true }).",
  object: "Use field.group({ fields: { ... } }).",
  user: "Use field.account(), in a field called like cookId.",
  integer: "Use field.number(). It is whole unless you set decimals.",
  timestamp: "Use field.datetime().",
  id: "Every entry has an id already. For a link to another collection use field.reference.",
} as const;

interface JsonOptions extends Named {
  /** "read" is the default. */
  staff?: "read" | "hidden";
}
type JsonField<Input, O extends boolean, P extends boolean> = Field<
  "json",
  Json,
  Input,
  O,
  false,
  P,
  "read" | "hidden"
>;
/** Whoever names the type of the value gets nothing else inferred, so each case has a line. */
interface JsonFunction {
  <Value = Json>(
    options: JsonOptions & { optional: true; private: true },
  ): JsonField<Value, true, true>;
  <Value = Json>(
    options: JsonOptions & { optional: true; private?: false },
  ): JsonField<Value, true, false>;
  <Value = Json>(
    options: JsonOptions & { private: true; optional?: false },
  ): JsonField<Value, false, true>;
  <Value = Json>(
    options?: JsonOptions & { optional?: false; private?: false },
  ): JsonField<Value, false, false>;
}

interface FieldFunctions {
  text<
    O extends boolean = false,
    P extends boolean = false,
    S extends May = "edit",
    V extends May = "edit",
    T extends boolean = false,
    const D extends string | { readonly [language: string]: string } = never,
    M extends boolean | undefined = undefined,
    Format extends "email" | "url" | "phone" | undefined = undefined,
    N extends Permission = never,
  >(
    options?: Common<O, P, S, V, N> & {
      /** What it says until somebody changes it. For a field that is `translated`, write one for each language: `{ en: "Welcome", fr: "Bienvenue" }`. */
      default?: D &
        (D extends string
          ? unknown
          : T extends true
            ? unknown
            : Problem<"This field has one text for all languages. Add translated: true, or give it one text.">);
      multiline?: M;
      /** A phone number uses the region of the site's first language, such as GB in en-GB. */
      format?: Format;
      maxLength?: number;
      /** Each language has its own text. */
      translated?: T;
    },
  ): Field<"text", string, string, O, Has<D>, P, S, V, N> &
    InLanguages<T, D> & { readonly multiline: M; readonly format: Format };

  /**
   * The readable part of an address, such as `raag-yaman`. No two entries can share one.
   *
   * For pages below other pages, name the reference to the page above in `under`, such as
   * `parentId`. The slug of the team below "about" is then `about/team`.
   */
  slug<T extends boolean = false>(
    options: Named & { from: string; under?: string; translated?: T },
  ): Field<"slug", string, string, false, true, false> & InLanguages<T>;

  richText<
    O extends boolean = false,
    P extends boolean = false,
    S extends May = "edit",
    V extends May = "edit",
    const B extends Record<string, Block> = {},
    T extends boolean = false,
    const D extends string | WrittenText | { readonly [language: string]: WrittenText } = never,
  >(
    options?: Common<O, P, S, V> & {
      translated?: T;
      /** What it says until somebody changes it: `markdown("Ask at **the desk**.")`. For a field that is `translated`, write one for each language. */
      default?: D &
        (D extends string
          ? Problem<"Write formatted text with markdown() or html().">
          : D extends WrittenText
            ? unknown
            : T extends true
              ? unknown
              : Problem<"This field has one text for all languages. Add translated: true, or give it one text.">);
      /**
       * Parts that staff can put between two paragraphs, such as `{ video: { url: field.text() } }`.
       * With a label for staff it is `{ video: { label: "Film", fields: { url: field.text() } } }`.
       * `<RichText>` asks how to show each.
       */
      blocks?: B & {
        readonly [K in keyof B]: B[K] extends { label: string; fields: infer F }
          ? { readonly fields: ProblemsInText<F> }
          : ProblemsInText<B[K]>;
      };
    },
  ): Field<
    "richText",
    RichTextValue<BlockValues<FieldsOfBlocks<B>>>,
    RichTextValue<BlockValues<FieldsOfBlocks<B>>>,
    O,
    Has<D>,
    P,
    S,
    V
  > & { readonly blocks: FieldsOfBlocks<B> } & InLanguages<T, D>;

  /** A whole number, unless you set `decimals`. `min` and `max` hold when people save at once, too. */
  number<
    O extends boolean = false,
    P extends boolean = false,
    S extends May = "edit",
    V extends May = "edit",
    D extends number = never,
    Parts extends number = never,
    N extends Permission = never,
  >(
    options?: Common<O, P, S, V, N> & { default?: D; min?: number; max?: number; decimals?: Parts },
  ): Field<"number", number, number, O, Has<D>, P, S, V, N> & {
    readonly whole: [Parts] extends [never] ? true : false;
  };

  /**
   * An amount that staff or your code set. Name its currency, or several if a record can be in any
   * one of them, as the total of an order in rupees or in pounds:
   * `field.money({ currency: ["INR", "GBP"] })`. Only an amount in one currency can be filtered and
   * sorted by. A default is `money(25, "GBP")`. For a price that staff type once for each currency,
   * use `field.price`.
   */
  money<
    const W extends Currency | readonly [Currency, ...Currency[]],
    O extends boolean = false,
    P extends boolean = false,
    S extends May = "edit",
    V extends May = "edit",
    D extends Money<NoInfer<CurrenciesOf<W>>> = never,
    N extends Permission = never,
  >(
    options: Common<O, P, S, V, N> & { currency: W; default?: D },
  ): Field<
    W extends Currency ? "money" : "amount",
    Money<CurrenciesOf<W>>,
    Money<CurrenciesOf<W>>,
    O,
    Has<D>,
    P,
    S,
    V,
    N
  >;

  /**
   * What something costs, with one amount for each currency that the site sells in. Staff fill in
   * each one, and your code writes it as `{ INR: money(4999, "INR"), GBP: money(49, "GBP") }`. A
   * read gives one amount: in the `currency` that it asks for, or in the first one that the site
   * collects.
   */
  price<
    const C extends Currency,
    O extends boolean = false,
    S extends May = "edit",
    V extends May = "edit",
  >(
    options: Omit<Common<O, false, S, V>, "private"> & { currencies: readonly [C, ...C[]] },
  ): Field<"price", Money<C>, { readonly [K in C]: Money<K> }, O, false, false, S, V>;

  boolean<
    P extends boolean = false,
    S extends May = "edit",
    V extends May = "edit",
    N extends Permission = never,
  >(
    options?: Omit<Common<false, P, S, V, N>, "optional"> & { default?: boolean },
  ): Field<"boolean", boolean, boolean, false, true, P, S, V, N>;

  /** A day without a time, such as "2027-02-14". */
  date<
    O extends boolean = false,
    P extends boolean = false,
    S extends May = "edit",
    V extends May = "edit",
    D extends `${number}-${number}-${number}` = never,
    N extends Permission = never,
  >(
    options?: Common<O, P, S, V, N> & { default?: D },
  ): Field<"date", string, string, O, Has<D>, P, S, V, N>;

  datetime<
    O extends boolean = false,
    P extends boolean = false,
    S extends May = "edit",
    V extends May = "edit",
    N extends Permission = never,
  >(
    options?: Common<O, P, S, V, N>,
  ): Field<"datetime", Date, Date, O, false, P, S, V, N>;

  /** A time of day, such as "18:30", for a weekly class or opening hours. `site.at(day, time)` gives the moment on one day. */
  time<
    O extends boolean = false,
    P extends boolean = false,
    S extends May = "edit",
    V extends May = "edit",
    D extends `${number}:${number}` = never,
    N extends Permission = never,
  >(
    options?: Common<O, P, S, V, N> & { default?: D },
  ): Field<"time", string, string, O, Has<D>, P, S, V, N>;

  /** New selections must be on this list. Saved values can include earlier choices. Use `many: true` for several. */
  select<
    const T extends string,
    O extends boolean = false,
    P extends boolean = false,
    S extends May = "edit",
    V extends May = "edit",
    M extends boolean = false,
    const D = never,
    N extends Permission = never,
  >(
    options: Common<O, P, S, V, N> & {
      options: readonly T[];
      many?: M;
      /** The most that somebody can choose, with `many: true`. */
      max?: M extends true ? number : never;
      default?: D & (M extends true ? readonly NoInfer<T>[] : NoInfer<T>);
    },
  ): Field<
    "select",
    M extends true ? readonly string[] : string,
    M extends true ? readonly T[] : T,
    O,
    Has<D>,
    P,
    S,
    V,
    N
  >;

  image<
    O extends boolean = false,
    P extends boolean = false,
    S extends May = "edit",
    V extends May = "edit",
    N extends Permission = never,
  >(
    options?: Common<O, P, S, V, N>,
  ): Field<"image", ImageValue, File | ImageValue, O, false, P, S, V, N>;

  file<
    O extends boolean = false,
    P extends boolean = false,
    S extends May = "edit",
    V extends May = "edit",
    const Types extends readonly string[] = [],
    N extends Permission = never,
  >(
    options?: Common<O, P, S, V, N> & { types?: Types; maxMb?: number },
  ): Field<"file", FileValue, File | FileValue, O, false, P, S, V, N> & {
    readonly recording: string extends Types[number]
      ? boolean
      : Extract<Types[number], `${"audio" | "video"}/${string}`> extends never
        ? false
        : true;
  };

  /**
   * Where something leads, such as a button. Staff choose a page of the site or type another address.
   * Your code reads the whole address, and gives one: that of another website, or the `url` of an
   * entry. A page that gets another address keeps its links. A link is `null` while its page isn't
   * online, also in a field that staff must fill in.
   */
  link<O extends boolean = false, P extends boolean = false, S extends May = "edit">(
    options?: Omit<Common<O, P, S, "edit">, "visitor">,
  ): Field<"link", string | null, string, O, false, P, S>;

  /**
   * What is said in a video or a recording, with times. Staff upload a subtitle file (.srt or .vtt) here.
   * If `from` names the `file` field beside it with the recording, they can also press a button, and
   * Pakshi listens and writes it. They read and correct it before they publish. Replacing that
   * recording makes the transcript `null` until staff update it. Lists omit top-level transcripts.
   * Read one entry with `get` to receive them.
   */
  transcript<
    O extends boolean = false,
    P extends boolean = false,
    S extends May = "edit",
    V extends May = "edit",
    const From extends string = never,
    T extends boolean = false,
  >(
    options?: Common<O, P, S, V> & {
      from?: From;
      /** Each language has its own subtitles. */ translated?: T;
    },
  ): Field<"transcript", TranscriptValue, TranscriptValue | File, O, false, P, S, V> & {
    readonly from: From;
  } & InLanguages<T>;

  /** Points at an entry of another collection. Name it like `courseId`, and `include` adds `course`. */
  reference<
    const To extends string,
    O extends boolean = false,
    M extends boolean = false,
    S extends May = "edit",
    V extends May = "edit",
    N extends Permission = never,
  >(
    options: Omit<Common<O, false, S, V, N>, "private"> & {
      to: To;
      many?: M;
      /** The most that somebody can choose, with `many: true`. */
      max?: M extends true ? number : never;
      /** What happens here when staff or your code delete the other one. The default is "refuse". */
      whenDeleted?: "refuse" | "delete" | (O extends true ? "clear" : never);
    },
  ): ReferenceField<To, M, O, S, V, N>;

  /**
   * A person with an account, in a field called like `cookId`. `include: { cook: true }` adds their
   * `id` and `name`, or `null` once the account is gone. A write that names an account which isn't
   * there is refused.
   */
  account<O extends boolean = false, S extends May = "edit">(
    options?: Omit<Common<O, false, S, "edit">, "private" | "visitor">,
  ): Field<"account", string, string, O, false, false, S>;

  /** An unguessable address that Pakshi makes for each record. Whoever has it may open the page, so reads leave it out until you pass `withPrivate: true`. Studio shows it with a copy button. */
  privateLink(
    options: Named & { path: `/${string}` },
  ): Field<"privateLink", PrivateLink, never, false, true, true>;

  /**
   * Items of one shape that staff add and drag. Each has an `id` that stays the same. A reference in
   * it is slow to follow back: before Pakshi deletes what it points at, it reads every list. Put one
   * that many records have beside the list.
   */
  list<
    const F extends Fields,
    O extends boolean = false,
    P extends boolean = false,
    S extends May = "edit",
    V extends May = "edit",
    T extends boolean = false,
  >(
    options: Common<O, P, S, V> & {
      /**
       * A text in an item can be `translated`. The languages then share the items and their order, and
       * each has its own words.
       */
      fields: F;
      min?: number;
      max?: number;
      /** Each language has a list of its own, with other items. */
      translated?: T;
    },
  ): ListField<F, O, P, S, V> & InLanguages<T>;

  /**
   * Fields that belong together and have one value each, such as the opening hours of a day. Your
   * code reads `hours.opens`. For several of the same, use `field.list`.
   */
  group<
    const F extends Fields,
    O extends boolean = false,
    P extends boolean = false,
    S extends May = "edit",
    V extends May = "edit",
  >(
    options: Common<O, P, S, V> & { fields: F },
  ): GroupField<F, O, P, S, V>;

  /**
   * Where somebody lives or a parcel goes. Studio asks for what the country needs, in its order and
   * by its names, and a wrong postcode is refused. Your code writes at least `line1`, `city` and
   * `country`, and reads `lines` too, ready for a page or a label.
   */
  address<
    O extends boolean = false,
    P extends boolean = false,
    S extends May = "edit",
    V extends May = "edit",
  >(
    options?: Common<O, P, S, V>,
  ): Field<"address", Address, NewAddress, O, false, P, S, V>;

  /**
   * Store plain JSON. In `field.json<{ score: number }>()`, TypeScript checks the score when
   * your code writes it. Reads and handler inputs give you `Json`. Check the shape before use,
   * or use `field.group` for known fields. Staff see the JSON as text unless you set
   * `staff: "hidden"`. Nothing filters or sorts by it.
   */
  json: JsonFunction;

  /** Items of different shapes that staff add and drag. `type` says which one an item is. Each has its fields, or a label for staff as well: `{ film: { label: "Film", fields: { url: field.text() } } }`. */
  blocks<
    const B extends Record<string, Block>,
    O extends boolean = false,
    P extends boolean = false,
    S extends May = "edit",
    V extends May = "edit",
    T extends boolean = false,
  >(
    options: Common<O, P, S, V> & {
      /** A text in one can be `translated`, as in a `field.list`. */
      types: B;
      /** Each language has sections of its own, in an order of its own. */
      translated?: T;
    },
  ): BlocksField<FieldsOfBlocks<B>, O, P, S, V> & InLanguages<T>;
}

const isLabelled = (block: Block): block is LabelledBlock =>
  !(block.label === undefined || block.label instanceof Object);

/** Keeps the labels of blocks apart from their fields, as the definition has them. */
function divideBlocks(blocks: { readonly [name: string]: Block }) {
  const all = Object.entries(blocks);
  const versions = all.flatMap(([name, block]) =>
    isLabelled(block) && block.version ? [[name, block.version] as const] : [],
  );
  const labels = all.flatMap(([name, block]) => (isLabelled(block) ? [[name, block.label]] : []));
  return {
    fields: Object.fromEntries(
      // SAFETY: Only `field` makes a field, and it is its definition.
      all.map(([name, block]) => [
        name,
        (isLabelled(block) ? block.fields : block) as FieldDefinitions,
      ]),
    ),
    ...(versions.length > 0 && { versions: Object.fromEntries(versions) }),
    ...(labels.length > 0 && { labels: Object.fromEntries(labels) }),
  };
}

const isOneCurrency = (currency: string | readonly string[]): currency is string =>
  !(currency instanceof Object);

const kind =
  <K extends FieldDefinition["kind"]>(name: K) =>
  (options?: Without<FieldDefinition, "kind">) => ({ ...options, kind: name });

type InEach<Text> = { readonly [language: string]: Text };
const isOneText = (text: WrittenText | InEach<WrittenText>): text is WrittenText =>
  text.type === "rich-text";

function wireText(text: string | WrittenText | InEach<WrittenText>): WireText | InEach<WireText> {
  if (typeof text === "string")
    throw new TypeError(
      `The default "${text}" isn't formatted text. Write it with markdown() or html().`,
    );
  if (!isOneText(text))
    return Object.fromEntries(
      Object.entries(text).map(([language, own]) => [language, wireOne(own)]),
    );
  return wireOne(text);
}

function wireOne(text: WrittenText): WireText {
  // SAFETY: `markdown()` and `html()` make every one, and they put no pictures or blocks in it.
  const { document, plain } = text as WrittenText & { readonly document: Json };
  return { $text: { document, plain } };
}

type Builders = {
  [Name in keyof FieldFunctions]: (
    ...args: Parameters<FieldFunctions[Name]>
  ) => Pick<ReturnType<FieldFunctions[Name]>, "kind">;
};

const builders: Builders = {
  ...otherNames(elsewhere),
  text: kind("text"),
  slug: kind("slug"),
  richText: ({ blocks, default: text, ...options } = {}) => {
    const start = text && { default: wireText(text) };
    if (!blocks) return kind("richText")({ ...options, ...start });
    const { fields, ...labels } = divideBlocks(blocks);
    return kind("richText")({ ...options, ...start, blocks: fields, ...labels });
  },
  number: kind("number"),
  money: ({ default: amount, currency, ...options }) => {
    const start = amount && { default: wireMoney(amount.minorUnits, amount.currency) };
    return isOneCurrency(currency)
      ? kind("money")({ ...options, currency, ...start })
      : kind("amount")({ ...options, currencies: currency, ...start });
  },
  price: kind("price"),
  boolean: kind("boolean"),
  date: kind("date"),
  datetime: kind("datetime"),
  time: kind("time"),
  select: kind("select"),
  image: kind("image"),
  file: kind("file"),
  link: kind("link"),
  transcript: kind("transcript"),
  reference: kind("reference"),
  account: kind("account"),
  privateLink: kind("privateLink"),
  list: kind("list"),
  group: kind("group"),
  address: kind("address"),
  json: (options?: JsonOptions) => kind("json")({ staff: "read", ...options }),
  blocks: ({ types, ...options }) => {
    const { fields, ...labels } = divideBlocks(types);
    return kind("blocks")({ ...options, types: fields, ...labels });
  },
};

/** Every kind of field. The same ones describe content, records, forms, actions and workflows. */
export const field =
  // SAFETY: Builders checks the options and kind. Flags such as `hasDefault` exist only for the compiler.
  builders as FieldFunctions;
