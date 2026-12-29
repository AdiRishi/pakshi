import { Button } from "@repo/ui";
import { useState, type ReactNode } from "react";

import { useWords } from "../../i18n/words.ts";
import type { Order } from "../data.ts";
import { useThings } from "../things.ts";
import { type Chosen, chosenOf, Counts, type Items } from "./counts.tsx";
import { packingWords } from "./packing-words.ts";
import { words } from "./words.ts";

export const packable = (line: Order["lines"][number]) => line.toSend - line.missing - line.waiting;

/** What still has to be sent, and how much of it is there. */
export const piecesOf = ({ lines: all }: Order) => {
  const lines = all.filter(({ toSend }) => toSend > 0);
  const counts: Chosen = Object.fromEntries(lines.map((line) => [line.id, packable(line)]));
  return { lines, counts };
};

export function contentsOf(order: Order, items: Items) {
  const selected = new Map(items.map(({ line, quantity }) => [line, quantity]));
  const inside = [];
  const left = [];
  for (const line of order.lines) {
    const quantity = selected.get(line.id) ?? 0;
    if (quantity) inside.push({ ...line, quantity });
    if (line.toSend > quantity) left.push({ ...line, quantity: line.toSend - quantity });
  }
  return { inside, left };
}

const sum = (counts: readonly number[]) => counts.reduce((all, one) => all + one, 0);

export function usePackTitle(order: Order, counts: Chosen) {
  const text = useWords(words);
  const { lines } = piecesOf(order);
  const items = sum(chosenOf(lines, counts).map(({ quantity }) => quantity));
  const all = sum(lines.map(({ toSend }) => toSend));
  return text.sendTitle(items, order.status === "part_sent" && items === all);
}

interface PiecesProps {
  order: Order;
  counts: Chosen;
  onChange: (counts: Chosen) => void;
  error: string | undefined;
  /** A button for another way to send it. */
  otherWay?: ReactNode;
}

/** Lets somebody leave some things here for later. */
export function Pieces({ order, counts, onChange, error, otherWay }: PiecesProps) {
  const text = useWords(words);
  const { lines } = piecesOf(order);
  const pack = useWords(packingWords);
  const describe = useThings();
  const { inside, left } = contentsOf(order, chosenOf(lines, counts));
  const [isPart, setIsPart] = useState(left.length > 0);
  const items = sum(inside.map(({ quantity }) => quantity));
  const remaining = sum(left.map(({ quantity }) => quantity));
  return (
    <>
      {!isPart && (
        <p className="wrap-anywhere">
          <strong>{pack.inside}</strong> · {describe(inside)}
        </p>
      )}
      {isPart && (
        <Counts lines={lines} mostOf={packable} counts={counts} onChange={onChange} error={error} />
      )}
      <div className="-ms-3 flex flex-wrap empty:hidden">
        {!isPart && items > 1 && (
          <Button label={text.sendPart} variant="quiet" onAction={() => setIsPart(true)} />
        )}
        {otherWay}
      </div>
      {remaining > 0 && items > 0 && (
        <div className="text-muted-foreground wrap-anywhere">
          <p>{text.restWaits(remaining)}</p>
          {describe(left)}
        </div>
      )}
    </>
  );
}
