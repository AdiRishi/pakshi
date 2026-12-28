import { useCallback } from "react";

/**
 * Gives a ref for a bar that stays at the top of the screen. The element after it gets the height of
 * the bar as this CSS property, so that what stays on the screen in there can stand below the bar.
 */
export const useBarHeight = (property: `--${string}`) =>
  useCallback(
    (bar: HTMLElement | null) => {
      const below = bar?.nextElementSibling;
      if (!bar || !(below instanceof HTMLElement)) return undefined;
      const measure = () => below.style.setProperty(property, `${bar.offsetHeight}px`);
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(bar);
      return () => observer.disconnect();
    },
    [property],
  );
