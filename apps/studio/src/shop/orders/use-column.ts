import { useEffect, useEffectEvent, useRef } from "react";

const inputsIn = (column: HTMLElement) => [...column.querySelectorAll("input")];

/**
 * Lets somebody fill fields that stand below each other as a column of a table. A scanner ends each number
 * with Enter and goes on with the next field, and lines that somebody pastes fill this field and those
 * below it. It gives the `ref` of what is around the fields.
 */
export function useColumn(onLines: (from: number, lines: readonly string[]) => void) {
  const fill = useEffectEvent(onLines);
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const column = element.current;
    if (!column) return undefined;
    const ends = new AbortController();
    const goOn = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;
      const all = inputsIn(column);
      const next = all[all.indexOf(event.target) + 1];
      // From the last one, Enter leads to the button, as in every form that sends.
      if (!next) return;
      event.preventDefault();
      next.focus();
    };
    const paste = (event: ClipboardEvent) => {
      if (!(event.target instanceof HTMLInputElement)) return;
      const text = event.clipboardData?.getData("text/plain") ?? "";
      const lines = text.trimEnd().split(/\r?\n/u);
      if (lines.length < 2) return;
      event.preventDefault();
      fill(inputsIn(column).indexOf(event.target), lines);
    };
    column.addEventListener("keydown", goOn, { signal: ends.signal });
    column.addEventListener("paste", paste, { signal: ends.signal });
    return () => ends.abort();
  }, []);
  return element;
}
