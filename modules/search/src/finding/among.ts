import type { SiteDefinition } from "@repo/definition";
import { Call, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

/** Which passages a question is about. */
export interface Among {
  readonly languages: readonly [string, ...string[]];
  readonly collections: readonly string[];
  /** Leaves these entries out. */
  readonly besides: readonly string[];
}

export interface Asked {
  readonly in: readonly string[] | null;
  readonly limit: number;
  readonly currency?: string | undefined;
  readonly languages: Among["languages"] | null;
}

const mostResults = 20;
const invalid = (message: string, fix: string) => new Refusal({ code: "invalid", message, fix });

const problemWith = ({ search, languages }: SiteDefinition, asked: Asked) => {
  if (!search)
    return invalid(
      "This site has no search.",
      'Name what visitors can search in defineSite, as in search: { articles: ["title", "body"] }.',
    );
  const { in: collections, limit } = asked;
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
  const all: Among = {
    languages: asked.languages ?? [definition.languages[0]],
    collections: asked.in ?? Object.keys(definition.search ?? {}),
    besides: [],
  };
  return all;
});
