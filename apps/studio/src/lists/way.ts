import type { Json } from "@repo/definition/wire";
import { useCursorPages, type ListView } from "@repo/ui";
import { hashKey } from "@tanstack/react-query";
import { trimPathRight, useRouterState } from "@tanstack/react-router";
import { useLayoutEffect } from "react";

import { useMe } from "../shell/me.ts";
import type { ListAddress } from "./address.ts";
import { useWhileHere } from "./use-while-here.ts";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** A record's own Back link makes a new entry for the same list. */
    listKey?: string | undefined;
  }
}

interface Way {
  readonly address: ListAddress;
  readonly ids: readonly string[];
  readonly key: string | undefined;
  readonly query: string;
  readonly cursors: readonly string[];
}
const ways = new Map<string, Way>();

export function useListKey() {
  return useRouterState({
    select: ({ location, resolvedLocation, matches }) => {
      // The router updates the URL before the new page's code has loaded.
      const shown = matches.at(-1)?.pathname;
      const leaving = shown && trimPathRight(shown) !== trimPathRight(location.pathname);
      const { state } = leaving && resolvedLocation ? resolvedLocation : location;
      return state.listKey ?? state.__TSR_key;
    },
  });
}

export function useListPages(
  collection: string,
  view: ListView,
  asked: Readonly<Record<string, Json>>,
) {
  const { id, role, permissions, accessRevision } = useMe();
  const key = useListKey();
  const chosenIn = hashKey([
    id,
    role.id,
    permissions,
    accessRevision,
    collection,
    { ...asked, orderBy: null },
  ]);
  const query = hashKey([chosenIn, view.id, view.sort]);
  const previous = wayOf(collection);
  const start = previous?.key === key && previous?.query === query ? previous.cursors : undefined;
  const { cursor, pages, cursors } = useCursorPages({ ...view, id: query }, { start });
  return { cursor, pages, chosenIn, position: { collection, key, query, cursors } };
}

export function useKeepWay(
  { collection, key, query, cursors }: ReturnType<typeof useListPages>["position"],
  address: ListAddress,
  ids: readonly string[] | undefined,
) {
  const whileHere = useWhileHere();
  useLayoutEffect(() => {
    whileHere(() => {
      // Old rows stay clickable during a search. Keep the new address without the old neighbors.
      ways.set(collection, { address, ids: ids ?? [], key, query, cursors });
    });
  }, [collection, address, ids, key, query, cursors, whileHere]);
}

export function backToList(collection: string) {
  const way = wayOf(collection);
  return { search: way?.address ?? {}, state: { listKey: way?.key } };
}

export const forgetWay = (collection: string) => ways.delete(collection);
export const wayOf = (collection: string) => ways.get(collection);
