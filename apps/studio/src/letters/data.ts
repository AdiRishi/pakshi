import { queryOptions, type QueryClient } from "@tanstack/react-query";

import {
  pretended,
  type LetterPart,
  type LetterText,
  type LetterTexts,
  type PartKind,
} from "./pretended.ts";

type Calls = typeof pretended;

/** The letters ask here and not `api`, because no server answers yet. */
export const letters = {
  call: <Name extends keyof Calls>(name: Name, ...input: Parameters<Calls[Name]>) => {
    // SAFETY: TypeScript can't follow which function belongs to a name that isn't known yet.
    const answer = pretended[name] as (
      ...input: Parameters<Calls[Name]>
    ) => ReturnType<Calls[Name]>;
    return answer(...input);
  },
};

export const lettersQuery = queryOptions({
  queryKey: ["letters.list"],
  queryFn: () => letters.call("letters.list"),
  // One can be on its way, and a planned one leaves by itself.
  refetchInterval: 5000,
});
export const letterQuery = (id: string) =>
  queryOptions({
    queryKey: ["letters.open", id],
    queryFn: () => letters.call("letters.open", { id }),
    refetchInterval: ({ state: { data } }) => (data?.state.is === "going" ? 1500 : 20_000),
  });
export const readersQuery = queryOptions({
  queryKey: ["letters.readers"],
  queryFn: () => letters.call("letters.readers"),
});
export const setupQuery = queryOptions({
  queryKey: ["letters.setup"],
  queryFn: () => letters.call("letters.setup"),
});
export const lettersOfQuery = (person: string) =>
  queryOptions({
    queryKey: ["letters.of_person", person],
    queryFn: () => letters.call("letters.of_person", { person }),
  });

export const refreshLetters = (client: QueryClient) =>
  client.invalidateQueries({
    predicate: ({ queryKey: [name] }) => String(name).startsWith("letters."),
  });

const partOf = {
  heading: (id: string) => ({ id, kind: "heading", text: "" }) as const,
  text: (id: string) => ({ id, kind: "text", text: "" }) as const,
  button: (id: string) => ({ id, kind: "button", label: "", link: "" }) as const,
  picture: (id: string) => ({ id, kind: "picture", picture: null, alt: "" }) as const,
} satisfies { readonly [Kind in PartKind]: (id: string) => LetterPart };
export const partKinds = ["text", "heading", "picture", "button"] as const;
export const newPart = (kind: PartKind): LetterPart => partOf[kind](crypto.randomUUID());

export const nothingWritten: LetterText = { subject: "", parts: [] };
export const isWritten = ({ subject, parts }: LetterText = nothingWritten) =>
  subject.trim() !== "" || parts.length > 0;

/** The languages that a letter is in, in the order of the site. */
export const writtenIn = (texts: LetterTexts, languages: readonly string[]) =>
  languages.filter((language) => isWritten(texts[language]));

/** The subject in the first language that has one. */
export const subjectOf = (texts: LetterTexts, languages: readonly string[]) =>
  languages.map((language) => texts[language]?.subject.trim()).find(Boolean);
