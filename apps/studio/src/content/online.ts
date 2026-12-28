import { differsByLanguage } from "@repo/definition";

import type { Answer } from "../api.ts";
import type { Collection } from "../shell/site.ts";
import type { EntryState } from "./draft.ts";

/** Where one language of an entry stands, with a text of its own that visitors don't see yet. */
export type Standing = "draft" | "published" | "changed";

export function standingOf(
  language: string,
  state: EntryState | null,
  isUnsaved: (language: string) => boolean,
): Standing {
  if (!state?.published.some((one) => one.language === language)) return "draft";
  return state.rewritten.includes(language) || isUnsaved(language) ? "changed" : "published";
}

const hasTranslation = (fields: Collection["fields"]) =>
  Object.values(fields).some(differsByLanguage);

/** The languages that are ticked before somebody chooses. */
export const languagesToOffer = (
  { fields }: Pick<Collection, "fields">,
  all: readonly string[],
  language: string,
): readonly string[] => (hasTranslation(fields) ? [language] : all);

export type Version = Answer<"content.versions">[number];

/** What a version is to whoever reads one language. `versions` has the newest first. */
export function placeOf(
  version: Version,
  versions: readonly Version[],
  language: string,
  isOnline: boolean,
) {
  if (!version.isPublished) return { kind: "draft" } as const;
  if (!version.languages.includes(language)) return { kind: "elsewhere" } as const;
  const next = versions.findLast(
    (one) => one.isPublished && one.languages.includes(language) && one.number > version.number,
  );
  if (next) return { kind: "replaced", at: next.at } as const;
  return { kind: isOnline ? "online" : "offline" } as const;
}
