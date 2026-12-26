import { useEffect, useEffectEvent, useRef } from "react";

const inputsIn = (column: HTMLElement) => [
  ...column.querySelectorAll<HTMLInputElement>(
    "input:not([type=search], [type=hidden], [hidden], [aria-hidden=true], [tabindex='-1'])",
  ),
];

/**
 * Lets somebody fill fields that stand below each other as a column of a table. A scanner ends each number
 * with Enter and goes on with the next field. Of lines that somebody pastes it says at which field
 * they begin. It gives the `ref` of what is around the fields.
 */
export function useColumn(
  onLines: (from: number, lines: readonly string[]) => void,
  answeredSearch?: string,
) {
  const fill = useEffectEvent(onLines);
  const element = useRef<HTMLDivElement>(null);
  const scan = useRef<HTMLInputElement | null>(null);
  const focusResult = useEffectEvent(() => {
    if (!scan.current || scan.current.value !== answeredSearch || !element.current) return;
    scan.current = null;
    const [first] = inputsIn(element.current);
    first?.focus();
    first?.select();
  });
  useEffect(() => {
    focusResult();
  }, [answeredSearch]);

  useEffect(() => {
    const column = element.current;
    if (!column) return undefined;
    const ends = new AbortController();
    const goOn = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;
      if (event.target.type === "search") {
        event.preventDefault();
        scan.current = event.target;
        focusResult();
        return;
      }
      const all = inputsIn(column);
      const next = all[all.indexOf(event.target) + 1];
      // From the last one, Enter leads to the button, as in every form that sends.
      if (!next) return;
      event.preventDefault();
      next.focus();
      next.select();
    };
    const paste = (event: ClipboardEvent) => {
      if (!(event.target instanceof HTMLInputElement)) return;
      const from = inputsIn(column).indexOf(event.target);
      if (from < 0 || event.target.disabled) return;
      const text = event.clipboardData?.getData("text/plain") ?? "";
      const lines = text.trimEnd().split(/\r?\n/u);
      if (lines.length < 2) return;
      event.preventDefault();
      fill(from, lines);
    };
    const cancelScan = () => {
      scan.current = null;
    };
    column.addEventListener("input", cancelScan, { signal: ends.signal });
    column.addEventListener("focusout", cancelScan, { signal: ends.signal });
    column.addEventListener("keydown", goOn, { signal: ends.signal });
    column.addEventListener("paste", paste, { signal: ends.signal });
    return () => ends.abort();
  }, []);
  return element;
}
