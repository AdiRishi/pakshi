import { useInfiniteQuery, useQueries, type QueryClient } from "@tanstack/react-query";

import { api, ask, type Answer, type Question } from "../api.ts";
import { useSite } from "../shell/site.ts";

export const emailsQuery = ask("email.list", {});
export const emailQuery = (id: string) => ask("email.open", { id });
export const logoQuery = ask("email.logo", {});
export type OpenedEmail = Answer<"email.open">;
export type Delivery = Answer<"email.history">[number];

export const refreshEmails = (client: QueryClient) =>
  client.invalidateQueries({
    predicate: ({ queryKey: [name] }) => String(name).startsWith("email."),
  });

export const emailStandingQuery = ask("email.standing", {});

export const canTryEmail = ({ from, state }: Answer<"email.standing">) =>
  Boolean(from) && state !== "missing" && state !== "pretend";

const isOnItsWay = ({ state }: Pick<Delivery, "state">) =>
  state === "queued" || state === "retrying";

export const testsQuery = (id: string) => ({
  ...ask("email.history", { id, tests: true }),
  staleTime: 0,
  refetchInterval: ({
    state,
  }: {
    readonly state: { readonly data?: readonly Delivery[] | undefined };
  }) => (state.data?.some(isOnItsWay) ? 3000 : false),
});

type History = Question<"email.history">;
const start: History["before"] = undefined;

export function useHistory(selection: Question<"email.summary">) {
  const totals = { ...selection };
  delete totals.problems;
  return useInfiniteQuery({
    queryKey: ["email.history", "pages", selection],
    initialPageParam: start,
    queryFn: async ({ pageParam }: { pageParam: History["before"] }) => {
      const summary = pageParam ? [] : await api.call("email.summary", totals);
      const rows = await api.call("email.history", {
        ...selection,
        ...(pageParam && { before: pageParam }),
      });
      return { rows, summary };
    },
    getNextPageParam: ({ rows }) => {
      const last = rows.length === 100 && rows.at(-1);
      return last ? { queuedAt: last.queuedAt, sequence: last.sequence } : undefined;
    },
    staleTime: 0,
    refetchInterval: ({ state }) =>
      state.data?.pages.some(
        ({ rows, summary }) => rows.some(isOnItsWay) || summary.some(isOnItsWay),
      )
        ? 3000
        : false,
    select: ({ pages }) => ({
      rows: pages.flatMap(({ rows }) => rows),
      summary: pages[0]?.summary ?? [],
    }),
  });
}

/** The name of a site's own email without its version, because each version has an ID of its own. */
export const nameOf = (id: string) => id.replace(/@\d+$/u, "");

/** The forms of the site, and which email each of them answers with. */
export function useFormReplies() {
  const { collections } = useSite();
  const forms = collections.filter(({ made }) => made === "form");
  return useQueries({
    queries: forms.map(({ name }) => ask("forms.settings", { collection: name })),
    combine: (all) => ({
      error: all.find(({ error }) => error)?.error ?? null,
      forms: all.every(({ data }) => data)
        ? forms.map(({ name, label }, at) => {
            const { siteReply = null, reply = {} } = all[at]?.data ?? {};
            return { name, label, siteReply, languages: Object.keys(reply) };
          })
        : undefined,
      refetch: () => Promise.all(all.map(({ refetch }) => refetch())),
    }),
  });
}

export const emailPicture = {
  kind: "picture",
  types: ["image/png", "image/jpeg", "image/gif"],
  maxBytes: 1_000_000,
} as const;
