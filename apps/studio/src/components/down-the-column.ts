import type { KeyboardEvent } from "react";

const steps = new Map([
  ["Enter", 1],
  ["ArrowDown", 1],
  ["ArrowUp", -1],
]);

/** Goes to the next input with the same `data-column`, as in a spreadsheet. */
export function goDownTheColumn(event: KeyboardEvent<HTMLInputElement>) {
  const step = steps.get(event.key);
  if (step === undefined) return;
  event.preventDefault();
  const { column = "" } = event.currentTarget.dataset;
  const all = [
    ...document.querySelectorAll<HTMLInputElement>(`input[data-column="${CSS.escape(column)}"]`),
  ];
  all[all.indexOf(event.currentTarget) + step]?.focus();
}
