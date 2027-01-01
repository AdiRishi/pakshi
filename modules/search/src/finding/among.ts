import {
  searchFields,
  searchesByMeaning,
  type SiteDefinition,
  type SearchFields,
} from "@repo/definition";
import type { InputOf } from "@repo/module/contract";
import { Call, Refusal, type Release } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import type { search } from "../contract/index.ts";
import { liveRelease } from "../live.ts";

/** Which passages a question is about. */
export interface Among {
  readonly live: Release;
  readonly fields: Readonly<Record<string, SearchFields>>;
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

/** A previous release can have different storage keys or private fields inside a list or block. */
function sharedFields(caller: SiteDefinition, live: SiteDefinition, name: string): SearchFields {
  const selected = searchFields(caller, name);
  if (caller === live) return selected;
  const current = searchFields(live, name);
  const fields: Record<string, SearchFields[string]> = {};
  for (const [key, choice] of Object.entries(selected)) {
    const now = current[key];
    if (
      !now ||
      !Equal.equals(caller.collections[name]?.fields[key], live.collections[name]?.fields[key])
    )
      continue;
    if (choice === now || choice === "both") fields[key] = now;
    else if (now === "both") fields[key] = choice;
  }
  return fields;
}

/** Checks what the site asks, and says where to look. */
export const among = Effect.fnUntraced(function* (asked: Asked) {
  const { definition } = (yield* Call).release;
  const problem = problemWith(definition, asked);
  if (problem) return yield* problem;
  const mode = asked.mode ?? (asked.exact ? "exact" : "hybrid");
  const live = yield* liveRelease;
  if (!live) return yield* new Refusal({ code: "condition", message: "No release is live yet." });
  const names = Object.keys(definition.search ?? {});
  const requested = asked.in ?? names;
  const fields = Object.fromEntries(
    names.map((name) => [name, sharedFields(definition, live.definition, name)]),
  );
  // A result includes the caller's whole public entry, even fields outside the search.
  const collections = requested.filter(
    (name) =>
      live.definition === definition ||
      Object.entries(definition.collections[name]?.fields ?? {}).every(([key, field]) =>
        Equal.equals(field, live.definition.collections[name]?.fields[key]),
      ),
  );
  const remote =
    mode === "hybrid" || mode === "semantic"
      ? collections.filter((name) =>
          Object.values(fields[name] ?? {}).some((choice) => choice !== "fullText"),
        )
      : [];
  if (
    mode === "semantic" &&
    !remote.length &&
    !requested.some((name) => searchesByMeaning(definition, name))
  )
    return yield* invalid(
      "No selected collection has a semantic index.",
      "Choose semantic or both for a public field in search.",
    );
  const all: Among = {
    mode,
    live,
    fields,
    remote,
    languages: asked.languages ?? [definition.languages[0]],
    collections,
    besides: [],
  };
  return all;
});
