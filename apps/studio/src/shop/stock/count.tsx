import { Ellipsis, History, Infinity as Endless, ListOrdered } from "lucide-react";
import { useState, type ReactNode } from "react";

import { IconButton } from "../../components/button.tsx";
import { goDownTheColumn } from "../../components/down-the-column.ts";
import { controlClass } from "../../components/field.tsx";
import { Menu, MenuItem } from "../../components/menu.tsx";
import { words as fieldWords } from "../../fields/words.ts";
import { useWords } from "../../i18n/words.ts";
import type { Stock } from "../data.ts";
import { words } from "./count-words.ts";
import { readCount } from "./counting.ts";
import { StockHistory } from "./history.tsx";
import { missingOf } from "./state.ts";
import type { Counting } from "./use-counting.ts";

interface CountProps {
  stock: Stock;
  counting: Counting;
}

/** What stands in the field of one variant, and what to know about it. */
export function useCount({ stock, counting }: CountProps) {
  const labels = useWords(words);
  const fieldText = useWords(fieldWords);
  const { variant, onShelf, promised, free, held, isCounted } = stock;
  const typed = counting.counts.get(variant);
  const from = typed ? typed.from : onShelf;
  /** Buyers have paid for so many more than there are. */
  const missing = missingOf(stock);
  const isKnown = isCounted && (onShelf ?? 0) >= 0;
  const text = typed ? typed.text : onShelf === null ? null : isKnown ? String(from) : "";
  const read = text === null ? undefined : readCount(text);
  const isWrong = text !== null && text.trim() !== "" && read === undefined;
  const isAgain = counting.again.has(variant) && !typed;
  return {
    /** `null` if it never runs out. */
    text,
    from,
    isChanged: counting.changes.some((one) => one.variant === variant),
    problem: isWrong ? fieldText.notWhole : isAgain ? labels.again : undefined,
    notes: [
      !isCounted && !typed && labels.uncounted,
      stock.isLow && text !== null && free !== null && free >= 0 && labels.low(free),
      missing > 0 && labels.missing(missing),
      promised > 0 && missing === 0 && labels.promised(promised),
      held > 0 && labels.held(held),
    ].filter((note) => note !== false),
  };
}

interface CountInputProps extends CountProps {
  id?: string;
  /** For one without a label of its own. */
  label?: string;
  text: string;
  isInvalid: boolean;
  describedBy: string | undefined;
}

/** One number to type. Enter goes to the next one, as in a spreadsheet. */
export const CountInput = ({
  id,
  label,
  text,
  isInvalid,
  describedBy,
  stock,
  counting,
}: CountInputProps) => (
  <input
    id={id}
    aria-label={label}
    data-column="count"
    type="text"
    inputMode="numeric"
    enterKeyHint="next"
    autoComplete="off"
    aria-invalid={isInvalid}
    aria-describedby={describedBy}
    value={text}
    onFocus={({ target }) => target.select()}
    onKeyDown={goDownTheColumn}
    onChange={({ target }) => counting.type(stock, target.value)}
    className={`${controlClass} max-w-20 text-right`}
  />
);

interface CountMenuProps extends CountProps {
  /** Such as "S, Moss". */
  name: string;
  isEndless: boolean;
  /** What else can be done with it. */
  children?: ReactNode;
}

/** Whether somebody counts it at all, and who counted it when. */
export function CountMenu({ name, isEndless, stock, counting, children }: CountMenuProps) {
  const labels = useWords(words);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  return (
    <>
      <Menu
        align="end"
        trigger={
          <IconButton label={labels.more(name)}>
            <Ellipsis aria-hidden />
          </IconButton>
        }
      >
        {isEndless ? (
          <MenuItem onClick={() => counting.type(stock, "")}>
            <ListOrdered aria-hidden />
            {labels.count}
          </MenuItem>
        ) : (
          <MenuItem onClick={() => counting.type(stock, null)}>
            <Endless aria-hidden />
            {labels.makeEndless}
          </MenuItem>
        )}
        <MenuItem onClick={() => setIsHistoryOpen(true)}>
          <History aria-hidden />
          {labels.history}
        </MenuItem>
        {children}
      </Menu>
      <StockHistory
        variant={stock.variant}
        name={name}
        isOpen={isHistoryOpen}
        onOpenChange={setIsHistoryOpen}
      />
    </>
  );
}
