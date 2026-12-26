import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

/**
 * Finds which columns have to go so that a table fits into its place. `columns` are those that can
 * go. The last one goes first.
 */
export function useFitting(columns: readonly string[], rows: readonly unknown[]) {
  const table = useRef<HTMLTableElement>(null);
  const [left, setLeft] = useState<readonly string[]>([]);

  const all = columns.join("\n");
  const measure = (names: string) => {
    const shown = table.current;
    const place = shown?.parentElement;
    if (!shown || !place) return;
    shown.toggleAttribute("data-measuring", true);
    let excess = shown.offsetWidth - place.clientWidth;
    const next: string[] = [];
    for (const name of names.split("\n").toReversed()) {
      if (excess <= 0) break;
      const heading = shown.querySelector<HTMLElement>(`thead [data-column="${CSS.escape(name)}"]`);
      excess -= heading?.offsetWidth ?? 0;
      next.push(name);
    }
    shown.toggleAttribute("data-measuring", false);
    setLeft((now) => (now.join("\n") === next.join("\n") ? now : next));
  };
  useLayoutEffect(() => measure(all), [all, rows]);

  const again = useEffectEvent(() => measure(all));
  useEffect(() => {
    const place = table.current?.parentElement;
    if (!place) return undefined;
    const observer = new ResizeObserver(again);
    observer.observe(place);
    return () => observer.disconnect();
  }, []);
  return { table, left };
}
