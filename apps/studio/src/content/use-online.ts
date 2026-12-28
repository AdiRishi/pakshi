import type { Fields } from "@repo/definition";
import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query";

import { api, ask } from "../api.ts";
import { flatten, type EntryState } from "./draft.ts";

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
  const isOnline = state !== null && state.published.length > 0;
  const { data } = useQuery({
    queryKey: ["content.online", entry, state?.revision],
    queryFn: isOnline
      ? () => api.call("content.online", { ...entry, revision: state.revision })
      : skipToken,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });
  return isOnline && data ? { values: flatten(fields, data), titles: data.titles } : undefined;
}
