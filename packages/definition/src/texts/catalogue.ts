import type { Reader, Sentence, Value } from "./said.ts";
import type { Places, Text, TextFile } from "./text.ts";
import { addTexts, write } from "./write.ts";

type ValuesFor<T> = {
  readonly [Name in Places<T>]: Name extends "count" ? number : Value;
};
/** A text without places takes no values. */
type With<T> = [Places<T>] extends [never] ? [] : [values: ValuesFor<T>];

/** Writes texts for one reader: `say("pay", { amount })`. */
export type Say<English extends TextFile> = <K extends keyof English & string>(
  key: K,
  ...values: With<English[K]>
) => string;

/** The texts of one module, in every language that Pakshi has for them. */
export interface Texts<English extends TextFile> {
  /** With a dot and the short name, it is the whole name of a text. */
  readonly id: string;
  /** Names a text without writing it yet, for a refusal or for something that is saved. */
  readonly said: <K extends keyof English & string>(
    key: K,
    ...values: With<English[K]>
  ) => Sentence;
  readonly in: (reader: Reader) => Say<English>;
}

function open<const English extends TextFile>(
  id: string,
  languages: { readonly en: English } & { readonly [language: string]: TextFile },
): Texts<English> {
  addTexts(id, languages);
  const said = (key: string, values?: Sentence["values"]) => ({
    key: `${id}.${key}`,
    ...(values && { values }),
  });
  return { id, said, in: (reader) => (key, values?) => write(said(key, values), reader) };
}

type Same<English> = { readonly [K in keyof English]: Text };

/** What anybody can read on the website or in an email. It doesn't compile without all five languages. */
export const visitorTexts = <const English extends TextFile>(
  id: string,
  languages: { readonly en: English } & Readonly<Record<"fr" | "hi" | "mfe" | "ar", Same<English>>>,
) => open(id, languages);

/** What only staff read, in the languages of Studio. */
export const staffTexts = <const English extends TextFile>(
  id: `${string}.staff`,
  languages: { readonly en: English; readonly fr: Same<English> },
) => open(id, languages);
