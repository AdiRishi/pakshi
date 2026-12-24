import { createStaffClient, StaffError, type Session } from "@pakshi/staff";
import { queryOptions, type QueryClient, type QueryKey } from "@tanstack/react-query";
import type { TFunction } from "i18next";

export const api = createStaffClient(new URL("../", location.href));

/** Shows the same message as any other address that no longer leads anywhere. */
export function found<T>(value: T | null): T {
  if (value === null) throw new StaffError(404);
  return value;
}

export const sessionQuery = queryOptions({
  queryKey: ["session"],
  queryFn: () => api.session(),
  staleTime: 60_000,
});

/** Who keeps the staff accounts. It never changes while a page is open. */
export const accountsQuery = queryOptions({
  queryKey: ["accounts"],
  queryFn: () => api.accounts(),
  staleTime: Infinity,
});

/** What the site's modules offer this member. */
export const entriesQuery = queryOptions({
  queryKey: ["studio", "entries"],
  queryFn: () => api.studio("entries", null),
  staleTime: 60_000,
});

/** What waits in each place that has a badge. */
export const badgesQuery = queryOptions({
  queryKey: ["studio", "badges"],
  queryFn: () => api.studio("badges", null),
  refetchInterval: 60_000,
});

/** Reads a list again after a change, with the counts in the navigation that depend on it. */
export const refreshList = (client: QueryClient, list: QueryKey) =>
  Promise.all(
    [list, badgesQuery.queryKey].map((queryKey) => client.invalidateQueries({ queryKey })),
  );

export const formsQuery = queryOptions({
  queryKey: ["forms"],
  queryFn: () => api.forms("list", null),
});

export const teamQuery = queryOptions({
  queryKey: ["team"],
  queryFn: () => api.team(),
});

export const submissionQuery = (receipt: string) =>
  queryOptions({
    queryKey: ["submission", receipt],
    queryFn: async () => found(await api.forms("open", { receipt })),
    refetchInterval: ({ state }) =>
      state.data?.notification?.status === "pending" || state.data?.webhook?.status === "pending"
        ? 4_000
        : false,
  });

export const retentionQuery = (form: string) =>
  queryOptions({
    queryKey: ["retention", form],
    queryFn: async () => found(await api.forms("retention", { form })),
    // The current period decides whether a change needs a warning, so never start from an old one.
    gcTime: 0,
  });

export const contentQuery = queryOptions({
  queryKey: ["content"],
  queryFn: () => api.content("config", null),
  // Collections only change with a release, which also replaces Studio's page.
  staleTime: Infinity,
});

export function can(session: Session, ...permissions: string[]) {
  return permissions.some((permission) => session.permissions.includes(permission));
}

export function describeError(t: TFunction, error: Error) {
  if (!(error instanceof StaffError)) return t("error.network");
  switch (error.status) {
    case 403:
      return t("error.forbidden");
    case 404:
      return t("error.missing");
    case 429:
      return t("error.limited");
    default:
      return t("error.server");
  }
}
