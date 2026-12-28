import { Mark, useFormat } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import type { Item, Level } from "./items.ts";
import { words } from "./words.ts";

/** What an item has altogether, or on one shelf. */
export function numbersOf(item: Item, level?: Level) {
  if (level) {
    const { isCounted, onShelf, committed, held, available, incoming, inTransit } = level;
    return { isCounted, onShelf, committed, held, available, coming: incoming + inTransit };
  }
  const { isCounted, free, promised, held, levels } = item;
  return {
    isCounted,
    onShelf: free === null ? null : free + promised,
    committed: promised,
    held,
    available: free === null ? null : Math.max(0, free - held),
    coming: levels.reduce((sum, { incoming, inTransit }) => sum + incoming + inTransit, 0),
  };
}
type Numbers = ReturnType<typeof numbersOf>;

const Quiet = ({ children }: { children: string }) => (
  <span className="text-muted-foreground">{children}</span>
);

/** What somebody would count there. Nobody having counted isn't the same as nothing being there. */
export function OnHand({ isCounted, onShelf }: Pick<Numbers, "isCounted" | "onShelf">) {
  const text = useWords(words);
  const { number } = useFormat();
  if (onShelf === null) return <Quiet>{text.endless}</Quiet>;
  return isCounted ? number(onShelf) : <Quiet>{text.uncounted}</Quiet>;
}

export function Available({ isCounted, available, held }: Numbers) {
  const text = useWords(words);
  const { number } = useFormat();
  if (available === null) return <Quiet>{text.endless}</Quiet>;
  if (!isCounted) return <Quiet>{text.unknown}</Quiet>;
  return (
    <>
      <span className="font-semibold">{number(available)}</span>
      {held > 0 && (
        <span className="text-muted-foreground block">{text.heldNow(number(held))}</span>
      )}
    </>
  );
}

/** Why nobody can buy it, or that this is near. */
export function ItemMark({ item }: { item: Item }) {
  const text = useWords(words);
  const { number } = useFormat();
  const { free, held, isCounted, isLow, variants } = item;
  if (free === null) return null;
  if (!isCounted) return <Mark tone="waiting">{text.neverCounted}</Mark>;
  if (free < 0) return <Mark tone="bad">{text.short(number(-free))}</Mark>;
  if (!variants.some(({ isOnSale }) => isOnSale)) return <Mark>{text.offSale}</Mark>;
  if (free - held <= 0) return <Mark tone="bad">{held > 0 ? text.allHeld : text.soldOut}</Mark>;
  return isLow ? <Mark tone="waiting">{text.low}</Mark> : null;
}
