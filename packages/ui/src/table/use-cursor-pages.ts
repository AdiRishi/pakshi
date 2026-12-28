import { useState } from "react";

import { isSame } from "../form/is-same.ts";
import type { ListView } from "./view.ts";

/** The buttons under a list. A missing one can't be pressed. */
export interface Pages {
  readonly onPrevious?: (() => void) | undefined;
  readonly onNext?: (() => void) | undefined;
}

interface CursorPagesOptions {
  /** The way to the page that somebody comes back to. */
  start?: readonly string[] | undefined;
  /** Gets the way to the page that somebody goes to, for an app that keeps it. */
  onGo?: (cursors: readonly string[]) => void;
}

/**
 * The pages of a list whose server only says where the next one starts. It remembers the way that
 * somebody came, and starts over when the view changes.
 */
export function useCursorPages(
  { id, search, filters, sort }: ListView,
  { start = [], onGo }: CursorPagesOptions = {},
) {
  const shown = { id, search, filters, sort };
  const [way, setWay] = useState<{ of: typeof shown; cursors: readonly string[] }>({
    of: shown,
    cursors: start,
  });
  const cursors = isSame(way.of, shown) ? way.cursors : [];
  const go = (next: readonly string[]) => () => {
    setWay({ of: shown, cursors: next });
    onGo?.(next);
  };
  if (way.cursors.length && !cursors.length) setWay({ of: shown, cursors });
  return {
    cursors,
    /** What to ask the server for. The first page has none. */
    cursor: cursors.at(-1) ?? null,
    /** The buttons, with what the server said about the next page. */
    pages: (next: string | null | undefined): Pages => ({
      onPrevious: cursors.length ? go(cursors.slice(0, -1)) : undefined,
      onNext: next ? go([...cursors, next]) : undefined,
    }),
  };
}
