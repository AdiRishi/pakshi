import { isRedirect, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import type { Args } from "../page/input.ts";
import { readers } from "../page/on-this-page.ts";
import type { Query } from "../page/types.ts";

export interface UsedQuery<O> {
  /** `undefined` until it is there. */
  readonly data: O | undefined;
  /** True while something newer is on its way. */
  readonly pending: boolean;
  /** Why the last reading brought nothing, such as a lost connection. `data` is then what was there before. */
  readonly error: Error | null;
}

/**
 * Reads with a query from a component, for what changes while the page is open: a search box, "Show
 * more". It keeps what it had until the new data is there, and reads again after every action on the
 * page. Only if the first reading fails, the page shows its `errorComponent`. What a page shows first
 * belongs in its loader.
 */
export function useQuery<I, O>(query: Query<I, O>, ...input: Args<I>): UsedQuery<O> {
  const router = useRouter();
  const [found, setFound] = useState<{ readonly data: O; readonly for: string } | null>(null);
  const [failure, setFailure] = useState<{ readonly error: Error; readonly for: string } | null>(
    null,
  );
  const [running, setRunning] = useState(0);
  // The input is a new object at each render, so only another text makes it another input.
  const text = JSON.stringify(input);
  const [asked, setAsked] = useState({ text, input });
  if (asked.text !== text) setAsked({ text, input });

  useEffect(() => {
    /** Only the last reading counts, whichever answer comes last. */
    let last = 0;
    const read = async () => {
      const own = ++last;
      setRunning((count) => count + 1);
      try {
        const data = await query(...asked.input);
        if (own !== last) return true;
        setFound({ data, for: asked.text });
        setFailure(null);
        return true;
      } catch (error) {
        if (own !== last) return true;
        if (isRedirect(error)) {
          await router.navigate(router.resolveRedirect(error).options);
          return true;
        }
        // SAFETY: The router and React show whatever is thrown while a component renders.
        setFailure({ error: error as Error, for: asked.text });
        return false;
      } finally {
        setRunning((count) => count - 1);
      }
    };
    readers.add(read);
    read().catch(console.error);
    return () => {
      last = 0;
      readers.delete(read);
    };
  }, [query, asked, router]);

  if (failure && !found) throw failure.error;
  const isAnswered = found?.for === text || failure?.for === text;
  return {
    data: found?.data,
    pending: running > 0 || !isAnswered,
    error: failure?.error ?? null,
  };
}
