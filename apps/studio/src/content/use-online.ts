import type { Fields } from "@repo/definition";
import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query";

import { api, ask, type Answer } from "../api.ts";
import { flatten, type EntryState } from "./draft.ts";

interface EntryName {
  readonly collection: string;
  readonly id: string;
}

/** A colleague's step can add one, so it is asked for again whenever the entry has moved on. */
export const versionsQuery = (entry: EntryName, revision: string | undefined) => ({
  queryKey: ["content.versions", entry, revision],
  queryFn: () => api.call("content.versions", entry),
  placeholderData: keepPreviousData<Answer<"content.versions">>,
});

export const versionQuery = (entry: EntryName, number: number) => ({
  ...ask("content.open_version", { ...entry, number }),
  staleTime: Infinity,
});

/** What visitors see, by `keyFor`, in the languages that are online. Undefined until that is known. */
export function useOnline(entry: EntryName, fields: Fields, state: EntryState | null) {
  const isOnline = state !== null && state.published.length > 0;
  const { data, isPlaceholderData } = useQuery({
    queryKey: ["content.online", entry, state?.revision],
    queryFn: isOnline
      ? async () => ({
          ...(await api.call("content.online", { ...entry, revision: state.revision })),
          revision: state.revision,
        })
      : skipToken,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });
  if (!isOnline || !data) return undefined;
  return {
    values: flatten(fields, data),
    titles: data.titles,
    live: data,
    isRefreshing: isPlaceholderData,
  };
}

/** What goes online at the planned time, by `keyFor`, in the planned languages. */
export function usePlanned(entry: EntryName, fields: Fields, state: EntryState | null) {
  const isPlanned = state !== null && state.scheduled !== null;
  const { data } = useQuery({
    queryKey: ["content.planned", entry, state?.revision],
    queryFn: isPlanned
      ? () => api.call("content.planned", { ...entry, revision: state.revision })
      : skipToken,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });
  return isPlanned && data ? { values: flatten(fields, data), titles: data.titles } : undefined;
}
