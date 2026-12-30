import { useQueries } from "@tanstack/react-query";

import { invoiceQuery, type Invoice } from "./data.ts";

/**
 * What still counts of an invoice after its credit notes. It is `undefined` until the notes are read
 * that also credit another invoice, because only their lines say how much belongs to this one.
 */
export function useLeft({ document, number, related }: Invoice) {
  const notes = related.filter(
    ({ kind, corrects }) => kind === "credit_note" && corrects.includes(number),
  );
  const shared = useQueries({
    queries: notes.filter(({ corrects }) => corrects.length > 1).map(({ id }) => invoiceQuery(id)),
  });
  let left = document.gross;
  for (const { corrects, gross } of notes)
    if (corrects.length === 1) left -= gross.$money?.[0] ?? 0;
  for (const { data: note } of shared) {
    if (!note) return undefined;
    for (const line of note.document.lines) if (line.invoice === number) left -= line.gross;
  }
  return left;
}
