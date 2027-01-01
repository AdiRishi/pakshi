import type { SearchFound } from "@repo/ui";
import { useRef } from "react";

interface Page {
  readonly nextCursor: string | null;
}

/**
 * Gives a function that reads a page for a field that searches. The field counts its pages, and the
 * server names the next one only in its answer.
 */
export function useCursors() {
  const cursors = useRef<(string | null)[]>([]);
  return async <Found extends Page>(
    { page, signal }: Parameters<SearchFound>[1],
    read: (cursor: string | null) => Promise<Found>,
  ) => {
    const found = await read(page === 0 ? null : (cursors.current[page] ?? null));
    // Somebody typed on, and these pages belong to another search by now.
    if (!signal.aborted) cursors.current[page + 1] = found.nextCursor;
    return found;
  };
}
