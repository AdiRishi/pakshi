import { Ellipsis, History, Infinity as Endless, ListOrdered } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { IconButton } from "../../components/button.tsx";
import { goDownTheColumn } from "../../components/down-the-column.ts";
import { controlClass } from "../../components/field.tsx";
import { Menu, MenuItem } from "../../components/menu.tsx";
import type { Stock } from "../data.ts";
import { readCount } from "./counting.ts";
import { StockHistory } from "./history.tsx";
import type { Counting } from "./use-counting.ts";

interface CountProps {
  stock: Stock;
  counting: Counting;
}

/** What stands in the field of one variant, and what to know about it. */
export function useCount({ stock, counting }: CountProps) {
  const { t } = useTranslation();
  const { variant, onShelf, promised, free, held, isCounted } = stock;
  const typed = counting.counts.get(variant);
  const from = typed ? typed.from : onShelf;
  /** Buyers have paid for so many more than there are. */
  const missing = Math.max(0, -(free ?? 0) - stock.sells);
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
    problem: isWrong ? t("fields.notWhole") : isAgain ? t("stock.again") : undefined,
    notes: [
      !isCounted && !typed && t("stock.uncounted"),
      stock.isLow && text !== null && free !== null && free >= 0 && t("stock.low", { count: free }),
      missing > 0 && t("stock.missing", { count: missing }),
      promised > 0 && missing === 0 && t("stock.promised", { count: promised }),
      held > 0 && t("stock.held", { count: held }),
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
  const { t } = useTranslation();
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  return (
    <>
      <Menu
        align="end"
        trigger={
          <IconButton label={t("stock.more", { name })}>
            <Ellipsis aria-hidden />
          </IconButton>
        }
      >
        {isEndless ? (
          <MenuItem onClick={() => counting.type(stock, "")}>
            <ListOrdered aria-hidden />
            {t("stock.count")}
          </MenuItem>
        ) : (
          <MenuItem onClick={() => counting.type(stock, null)}>
            <Endless aria-hidden />
            {t("stock.makeEndless")}
          </MenuItem>
        )}
        <MenuItem onClick={() => setIsHistoryOpen(true)}>
          <History aria-hidden />
          {t("stock.history")}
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
