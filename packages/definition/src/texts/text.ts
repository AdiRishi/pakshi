/** Which one counts depends on `count` and on the language: Arabic has all six, English has two. */
const forms = ["zero", "one", "two", "few", "many", "other"] as const;
type Form = (typeof forms)[number];
type Plural = { readonly [F in Form]?: string } & { readonly other: string };

/**
 * A sentence with places for values, as in "Pay {amount}". One that counts has a sentence for each
 * kind of number: `{ one: "One try left.", other: "{count} tries left." }`.
 */
export type Text = string | Plural;
/** All sentences of one module in one language, by a short name for each. */
export interface TextFile {
  readonly [key: string]: Text;
}

type PlacesIn<T> = T extends `${string}{${infer Name}}${infer Rest}`
  ? Name | PlacesIn<Rest>
  : never;
/** The names of the values that a text needs. */
export type Places<T> = T extends string ? PlacesIn<T> : "count" | PlacesIn<T[keyof T]>;

/** Its name is the sentence that the compiler shows. */
type Problem<Sentence extends string> = { readonly [Name in Sentence]: never };
type OnlyIn<One, Other> = Exclude<Places<One>, Places<Other>>;
type CheckText<English, Own> = [OnlyIn<Own, English>] extends [never]
  ? Own extends string
    ? [OnlyIn<English, Own>] extends [never]
      ? unknown
      : Problem<`This leaves out {${OnlyIn<English, Own>}}.`>
    : Own extends { readonly other: infer Other }
      ? [OnlyIn<English, Other>] extends [never]
        ? unknown
        : Problem<`"other" leaves out {${OnlyIn<English, Other>}}.`>
      : unknown
  : Problem<`The English text has no {${OnlyIn<Own, English>}}.`>;
type Checked<English, Own> = {
  readonly [K in keyof Own]: K extends keyof English
    ? CheckText<English[K], Own[K]>
    : Problem<`The English file has no text "${K & string}".`>;
};

/**
 * The same texts in another language. It doesn't compile while one is missing, or has another value
 * than the English one.
 */
export const translation =
  <English extends TextFile>() =>
  <const Own extends TextFile>(
    texts: Own & Checked<English, Own> & { readonly [K in keyof English]: Text },
  ): Own =>
    texts;

export const placesIn = (text: Text): ReadonlySet<string> => {
  const sentences = isPlural(text) ? Object.values(text) : [text];
  const names = sentences.flatMap((one) =>
    [...one.matchAll(/\{(\w+)\}/gu)].map(([, name]) => name),
  );
  return new Set([
    ...names.filter((name) => name !== undefined),
    ...(isPlural(text) ? ["count"] : []),
  ]);
};

export const isPlural = (text: Text): text is Plural => text instanceof Object;
export const isForm = (name: string) => forms.some((form) => form === name);

/** The sentence for this number. `zero` is for 0, also where the language has no form for it. */
export const sentenceFor = (text: Text, count: number, language: string) => {
  if (!isPlural(text)) return text;
  const form = count === 0 && text.zero !== undefined ? "zero" : pluralOf(count, language);
  return text[form] ?? text.other;
};
const pluralOf = (count: number, language: string): Form =>
  new Intl.PluralRules(language).select(count);
