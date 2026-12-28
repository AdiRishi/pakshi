import { useLocation, useRouter } from "@tanstack/react-router";
import type { MouseEvent } from "react";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** Somebody came from the list that the page belongs to, so it is one step back. */
    isFromList?: boolean;
    /** The way to the page of a list that shows, from `useCursorPages`. */
    cursors?: readonly string[];
  }
}

/**
 * The way from a page to its list. Whoever came from there finds it as they left it, with what they
 * searched for and the page that they were on. The link works for everybody else.
 */
export function useBackToList() {
  const { history } = useRouter();
  const isFromList = useLocation({ select: ({ state }) => state.isFromList === true });
  return {
    isFromList,
    goBack: () => history.back({ ignoreBlocker: true }),
    onClick: (event: MouseEvent) => {
      const isPlain = !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
      if (!isFromList || !isPlain) return;
      event.preventDefault();
      history.back();
    },
  };
}
