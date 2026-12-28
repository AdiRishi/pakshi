import type { Json } from "@repo/definition/wire";
import {
  Loaded,
  Page,
  openView,
  type KeptView,
  type ListView,
  type SavedView,
  type ViewsProps,
} from "@repo/ui";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";

import { api, ask, type Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { readAddress, toStored, toView } from "./address.ts";
import { words } from "./words.ts";

interface TeamList {
  readonly operation:
    | "records.list"
    | "content.list"
    | "accounts.list"
    | "money.payments"
    | "money.memberships"
    | "orders.list";
  /** `null` for a list that isn't of one. */
  readonly collection: string | null;
}

export interface TeamViews {
  readonly list: TeamList;
  readonly saved: Answer<"staff.views">;
}

/** Resolve the list before restoring its page and selection. Keep observing it through a failed load. */
export function TeamViews({
  operation,
  collection,
  loadingPage,
  children,
}: TeamList & {
  /** Omit when the list already sits inside its page. */
  loadingPage?: Pick<ComponentProps<typeof Page>, "title" | "tabs">;
  children: (team: TeamViews) => ReactNode;
}) {
  const list = { operation, collection };
  const query = useQuery(ask("staff.views", { list }));
  const content = <Loaded from={query}>{(saved) => children({ list, saved })}</Loaded>;
  return loadingPage && !query.data ? <Page {...loadingPage}>{content}</Page> : content;
}

interface Options<List extends SavedView, Asked extends Readonly<Record<string, Json>>> {
  readonly team: TeamViews;
  /** Those that the page has by itself. */
  readonly lists: readonly List[];
  /** The one of them that isn't narrowed. */
  readonly everything: List;
  /** What the server is asked for a view that starts from one of these lists. */
  readonly askedOf: (list: List, view: KeptView) => Asked;
  readonly countOf: (asked: Asked, signal: AbortSignal) => Promise<number>;
}

type SavingProps = "onSaveView" | "onReplaceView" | "onRenameView" | "onDeleteView";

/** What a list needs to be kept for the team. */
interface Kept {
  /** The list of the page that it starts from, which can narrow it by more than its filters say. */
  readonly base: string;
  readonly isCounted: boolean;
  /** It would show too much, because a part of what it asks is gone. */
  readonly isBroken: boolean;
}

/** The lists above a table: those of the page, and then those that the team has saved. */
export function useTeamViews<List extends SavedView, Asked extends Readonly<Record<string, Json>>>({
  team,
  lists,
  everything,
  askedOf,
  countOf,
}: Options<List, Asked>) {
  const text = useWords(words);
  const client = useQueryClient();
  const { list } = team;
  const { operation } = list;

  const saved = team.saved.map(({ id, name, isCounted, view, problem }) => {
    const from = readAddress(view ?? {});
    const known = lists.find((one) => one.id === from.list);
    const base = known ?? everything;
    const isBroken = problem !== null || !known;
    // Without the rest of what it asked, its filters would show something else under its name.
    const { id: _, ...kept } = toView(isBroken ? {} : from, base.id);
    return {
      ...base,
      id,
      name,
      view: kept,
      group: undefined,
      empty: undefined,
      problem: isBroken
        ? { title: text.viewBroken, text: problem ?? text.viewBrokenWhy }
        : undefined,
      canChange: true,
      base: base.id,
      isCounted,
      isBroken,
    };
  });
  const counts = useQueries({
    queries: saved.map((one) => {
      const asked = askedOf(one, one.view);
      return {
        queryKey: [operation, "count", asked],
        queryFn: ({ signal }: { signal: AbortSignal }) => countOf(asked, signal),
        enabled: one.isCounted && !one.isBroken,
      };
    }),
  });
  const own = (one: List) => ({ ...one, base: one.id, isCounted: false, isBroken: false });
  const all: readonly (List & Kept)[] = [
    ...lists.map(own),
    ...saved.map((one, at) => ({ ...one, count: counts[at]?.data })),
  ];

  const refresh = async () => {
    // The page only opens a list that it knows.
    await client.invalidateQueries(ask("staff.views", { list }));
    await client.invalidateQueries({ queryKey: [operation, "count"] });
  };
  const save = async (start: List & Kept, view: SavedView & Pick<Kept, "isCounted">) => {
    const { id: _, ...kept } = openView(view);
    await api.call("staff.save_view", {
      id: view.id,
      name: view.name,
      isCounted: view.isCounted,
      list,
      asked: askedOf(start, kept),
      view: toStored({ ...kept, id: start.base }),
    });
    await refresh();
  };

  const openOf = ({ id }: Pick<ListView, "id">) =>
    all.find((one) => one.id === id) ?? own(everything);

  return {
    lists: all,
    openOf,
    /** What somebody can do with the list that is open now. */
    savingOf: ({ id: open }: ListView): Pick<ViewsProps, SavingProps> => ({
      ...(!openOf({ id: open }).isBroken && {
        onRenameView: async (id, about) => {
          const start = openOf({ id });
          await save(start, { ...start, ...about });
        },
      }),
      onSaveView: async (view, about) => {
        const made = { ...about, id: crypto.randomUUID(), view };
        await save(openOf({ id: open }), made);
        return made;
      },
      onReplaceView: async (id, view) => {
        const start = openOf({ id });
        await save(start, { ...start, view });
      },
      onDeleteView: async (id) => {
        await api.call("staff.delete_view", { id, list });
        // The page opens another one before this one is gone.
        refresh().catch(reportError);
      },
    }),
  };
}
