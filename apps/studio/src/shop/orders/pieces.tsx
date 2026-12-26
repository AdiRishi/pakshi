import { Button } from "@repo/ui";
import { useState, type ReactNode } from "react";

import { useWords } from "../../i18n/words.ts";
import type { Order } from "../data.ts";
import { type Chosen, chosenOf, Counts } from "./counts.tsx";
import { words } from "./words.ts";

export const packable = (line: Order["lines"][number]) => line.toSend - line.missing - line.waiting;

/** What still has to be sent, and how much of it is there. */
export const piecesOf = ({ lines: all }: Order) => {
  const lines = all.filter(({ toSend }) => toSend > 0);
  const counts: Chosen = Object.fromEntries(lines.map((line) => [line.id, packable(line)]));
  return { lines, counts };
};

const sum = (counts: readonly number[]) => counts.reduce((all, one) => all + one, 0);

/** Such as "Pack 3 items and send them". */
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
  // Whoever packs sends what is there, unless they choose something else.
  const [isPart, setIsPart] = useState(order.missing + order.waiting > 0);
  const items = sum(chosenOf(lines, counts).map(({ quantity }) => quantity));
  const all = sum(lines.map(({ toSend }) => toSend));
  return (
    <>
      {isPart && (
        <Counts lines={lines} mostOf={packable} counts={counts} onChange={onChange} error={error} />
      )}
      <div className="-ms-3 flex flex-wrap empty:hidden">
        {!isPart && all > 1 && (
          <Button label={text.sendPart} variant="quiet" onAction={() => setIsPart(true)} />
        )}
        {otherWay}
      </div>
      {items < all && items > 0 && <p>{text.restWaits(all - items)}</p>}
    </>
  );
}
