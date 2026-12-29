import { authorError, type Wrong } from "./advice.ts";

/** Names that other tools have and Pakshi doesn't, each with what to write in its place. */
type Sentences = { readonly [name: string]: string };

/**
 * A function for each name. Calling one is a mistake: the compiler answers with the sentence, and
 * code that isn't type-checked throws it.
 */
export type OtherNames<Names extends Sentences> = {
  readonly [K in keyof Names]: Wrong<Names[K]>;
};

export function otherNames<const Names extends Sentences>(names: Names): OtherNames<Names>;
export function otherNames(names: Sentences) {
  const refuse = (message: string) => () => {
    throw authorError(message);
  };
  return Object.fromEntries(
    Object.entries(names).map(([name, text]) => [name, refuse(text)] as const),
  );
}
