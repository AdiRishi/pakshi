import { createStaffClient, StaffError, type Permission, type Session } from "@pakshi/staff";
import { queryOptions } from "@tanstack/react-query";
import type { TFunction } from "i18next";

export const api = createStaffClient(new URL("../", location.href));

export const sessionQuery = queryOptions({
  queryKey: ["session"],
  queryFn: () => api.session(),
  staleTime: 60_000,
});

export const unreadQuery = queryOptions({
  queryKey: ["unread"],
  queryFn: () => api.inbox({ status: "unread" }),
  select: (page) => page.unread,
  refetchInterval: 60_000,
});

export const formsQuery = queryOptions({
  queryKey: ["forms"],
  queryFn: () => api.forms(),
});

export const teamQuery = queryOptions({
  queryKey: ["team"],
  queryFn: () => api.team(),
});

export const submissionQuery = (receipt: string) =>
  queryOptions({
    queryKey: ["submission", receipt],
    queryFn: () => api.open(receipt),
    refetchInterval: ({ state }) =>
      state.data?.notification?.status === "pending" ? 4_000 : false,
  });

export const contentQuery = queryOptions({
  queryKey: ["content"],
  queryFn: () => api.content.config(),
  // Collections only change with a release, which also replaces Studio's page.
  staleTime: Infinity,
});

export function can(session: Session, ...permissions: Permission[]) {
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
