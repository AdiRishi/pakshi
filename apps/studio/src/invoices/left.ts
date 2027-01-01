import { math } from "@repo/definition/numbers/site";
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
  const credited = [];
  for (const { corrects, gross } of notes)
    if (corrects.length === 1) credited.push(gross.$money?.[0] ?? 0);
  for (const { data: note } of shared) {
    if (!note) return undefined;
    for (const line of note.document.lines) if (line.invoice === number) credited.push(line.gross);
  }
  return math.exact(document.gross).minus(...credited).units;
}
