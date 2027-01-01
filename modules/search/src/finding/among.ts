import { searchesByMeaning, type SiteDefinition } from "@repo/definition";
import type { InputOf } from "@repo/module/contract";
import { Call, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { search } from "../contract/index.ts";

/** Which passages a question is about. */
export interface Among {
  readonly mode: NonNullable<Asked["mode"]>;
  readonly remote: readonly string[];
  readonly languages: readonly [string, ...string[]];
  readonly collections: readonly string[];
  /** Leaves these entries out. */
  readonly besides: readonly string[];
}

export type Asked = Omit<InputOf<typeof search, "find">, "words">;

const mostResults = 20;
const invalid = (message: string, fix: string) => new Refusal({ code: "invalid", message, fix });

const problemWith = (site: SiteDefinition, asked: Asked) => {
  const { search, languages } = site;
  if (!search)
    return invalid(
      "This site has no search.",
      'Name what visitors can search in defineSite, as in search: { articles: { title: "fullText" } }.',
    );
  if (asked.mode === undefined && site.format >= 7)
    return invalid("Choose a search mode.", 'Use mode: "fullText", "semantic" or "hybrid".');
  const { in: collections, limit } = asked;
  if (asked.where && collections?.length !== 1)
    return invalid("Filters need one collection.", "Set in to one collection.");
  const unknown = collections?.find((name) => !Object.hasOwn(search, name));
  if (unknown !== undefined)
    return invalid(
      `Search doesn't look in "${unknown}". It looks in ${Object.keys(search).join(", ")}.`,
      `Add ${unknown} to search in defineSite, with the fields to look in.`,
    );
  if (limit < 1 || limit > mostResults)
    return invalid(`limit is ${limit}, and can be from 1 to ${mostResults}.`, "Ask for fewer.");
  const foreign = asked.languages?.find((language) => !languages.includes(language));
  if (foreign !== undefined)
    return invalid(`The site has no language "${foreign}".`, `Use one of ${languages.join(", ")}.`);
  return null;
};

/** Checks what the site asks, and says where to look. */
export const among = Effect.fnUntraced(function* (asked: Asked) {
  const { definition } = (yield* Call).release;
  const problem = problemWith(definition, asked);
  if (problem) return yield* problem;
  const mode = asked.mode ?? (asked.exact ? "exact" : "hybrid");
  const collections = asked.in ?? Object.keys(definition.search ?? {});
  const remote =
    mode === "hybrid" || mode === "semantic"
      ? collections.filter((name) => searchesByMeaning(definition, name))
      : [];
  if (mode === "semantic" && !remote.length)
    return yield* invalid(
      "No selected collection has a semantic index.",
      "Choose semantic or both for a public field in search.",
    );
  const all: Among = {
    mode,
    remote,
    languages: asked.languages ?? [definition.languages[0]],
    collections,
    besides: [],
  };
  return all;
});
