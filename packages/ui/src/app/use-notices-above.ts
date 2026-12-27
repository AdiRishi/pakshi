import { useCallback } from "react";

import { useIsWide } from "./use-is-wide.ts";

const property = "--notices-bottom";

/**
 * Gives a ref for a bar that stays at the bottom of a phone. Messages stand above it, wherever it
 * goes while the page scrolls, or at the bottom of the screen where there is more room.
 */
export function useNoticesAbove() {
  const isWide = useIsWide();
  return useCallback(
    (bar: HTMLElement | null) => {
      if (!bar || isWide) return undefined;
      const { style } = document.documentElement;
      const place = () => {
        const { top, bottom } = bar.getBoundingClientRect();
        // The page begins below the button of the menu.
        const begins = bar.closest("main")?.offsetTop ?? 0;
        if (bottom <= begins || top >= innerHeight) style.removeProperty(property);
        else if (top - begins < innerHeight - bottom) style.setProperty(property, "1rem");
        else style.setProperty(property, `${innerHeight - top + 8}px`);
      };
      // The page can also change its length, such as when a list has other rows.
      const sizes = new ResizeObserver(place);
      sizes.observe(bar);
      sizes.observe(document.body);
      const leaving = new AbortController();
      const { signal } = leaving;
      addEventListener("scroll", place, { passive: true, signal });
      addEventListener("resize", place, { signal });
      return () => {
        sizes.disconnect();
        leaving.abort();
        style.removeProperty(property);
      };
    },
    [isWide],
  );
}
