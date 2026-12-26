import type { Fields } from "@repo/definition";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";

import { api, ask } from "../api.ts";
import type { Values } from "../fields/values.ts";
import { flatten, partsOf, shared, type EntryState } from "./draft.ts";

interface EntryName {
  readonly collection: string;
  readonly id: string;
}

export const versionsQuery = (entry: EntryName) => ask("content.versions", entry);
export const versionQuery = (entry: EntryName, number: number) => ({
  ...ask("content.open_version", { ...entry, number }),
  staleTime: Infinity,
});

/** What visitors see, by `keyFor`, in the languages that are online. Undefined until that is known. */
export function useOnline(entry: EntryName, fields: Fields, state: EntryState | null) {
  const published = state?.published.map(({ language }) => language) ?? [];
  const { data: versions = [] } = useQuery({
    // A colleague can have published it.
    queryKey: ["content.versions", entry, state?.revision],
    queryFn: () => api.call("content.versions", entry),
    placeholderData: keepPreviousData,
    enabled: published.length > 0,
  });
  const newest = versions.find(({ isPublished }) => isPublished);
  const wanted = published.flatMap((language) => {
    const version = versions.find((one) => one.isPublished && one.languages.includes(language));
    return version ? [{ language, number: version.number }] : [];
  });
  // What all languages share goes online with any of them.
  const parts = newest ? [...wanted, { language: shared, number: newest.number }] : [];
  const found = useQueries({
    queries: parts.map(({ number }) => versionQuery(entry, number)),
    combine: (all) => all.map(({ data }) => data),
  });
  if (!published.length || !newest || found.some((one) => !one)) return undefined;
  const values: Values = Object.fromEntries(
    parts.flatMap(({ language }, at) =>
      Object.entries(found[at] ? flatten(fields, found[at]) : {}).filter(
        ([key]) => partsOf(key).language === language,
      ),
    ),
  );
  return { values, number: newest.number, titles: found.flatMap((one) => one?.titles ?? []) };
}
