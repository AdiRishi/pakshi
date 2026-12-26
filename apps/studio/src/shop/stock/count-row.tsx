import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Ellipsis, History, Infinity as Endless, ListOrdered } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { ask } from "../../api.ts";
import { Button, IconButton } from "../../components/button.tsx";
import { Dialog, DialogActions } from "../../components/dialog.tsx";
import { goDownTheColumn } from "../../components/down-the-column.ts";
import { controlClass } from "../../components/field.tsx";
import { Menu, MenuItem } from "../../components/menu.tsx";
import { Empty, Loading, LoadFailed } from "../../components/states.tsx";
import { formatMoment } from "../../format/dates.ts";
import { useClock } from "../../shell/site.ts";
import type { Stock } from "../data.ts";
import { readCount } from "./counting.ts";
import type { Counting } from "./use-counting.ts";

interface CountRowProps {
  /** Such as "S, Moss". */
  name: string;
  stock: Stock;
  counting: Counting;
}

/** One number to type. Enter goes to the next one, as in a spreadsheet. */
export function CountRow({ name, stock, counting }: CountRowProps) {
  const { t } = useTranslation();
  const id = useId();
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const { variant, toSend, held, isCounted } = stock;
  const typed = counting.counts.get(variant);
  const from = typed ? typed.from : stock.stock;
  /** Buyers have paid for so many more than there are. */
  const missing = Math.max(0, -(stock.stock ?? 0));
  const isKnown = isCounted && missing === 0;
  const text = typed ? typed.text : stock.stock === null ? null : isKnown ? String(from) : "";
  const isEndless = text === null;
  const read = isEndless ? undefined : readCount(text);
  const isWrong = !isEndless && text.trim() !== "" && read === undefined;
  const isAgain = counting.again.has(variant) && !typed;
  const isChanged = counting.changes.some((one) => one.variant === variant);
  const problem = isWrong ? t("fields.notWhole") : isAgain ? t("stock.again") : undefined;
  const notes = [
    !isCounted && !typed && t("stock.uncounted"),
    missing > 0 && t("stock.missing", { count: missing }),
    toSend > 0 && missing === 0 && t("stock.toSend", { count: toSend }),
    held > 0 && t("stock.held", { count: held }),
  ].filter((note) => note !== false);
  const hasNote = problem !== undefined || notes.length > 0;
  return (
    <li className="flex items-center gap-x-3 py-1.5 pl-2">
      <div className="min-w-0 flex-1">
        <label htmlFor={isEndless ? undefined : id} className="wrap-anywhere">
          {name}
        </label>
        {hasNote && (
          <p id={`${id}-note`} className="text-muted-foreground text-sm text-pretty">
            {problem && <span className="text-danger block">{problem}</span>}
            {notes.join(" ")}
          </p>
        )}
      </div>
      {isChanged && isCounted && (
        <span className="text-muted-foreground flex shrink-0 items-center gap-1.5 text-sm">
          <span className="sr-only">{t("stock.was")} </span>
          {from ?? <Endless aria-label={t("stock.endless")} className="size-4" />}
          <ArrowRight aria-hidden className="size-3.5" />
        </span>
      )}
      {isEndless ? (
        <span className="text-muted-foreground flex h-11 shrink-0 items-center text-sm lg:h-9">
          {t("stock.endless")}
        </span>
      ) : (
        <input
          id={id}
          data-column="count"
          type="text"
          inputMode="numeric"
          enterKeyHint="next"
          autoComplete="off"
          aria-invalid={problem !== undefined}
          aria-describedby={hasNote ? `${id}-note` : undefined}
          value={text}
          onFocus={({ target }) => target.select()}
          onKeyDown={goDownTheColumn}
          onChange={({ target }) => counting.type(stock, target.value)}
          className={`${controlClass} max-w-20 text-right`}
        />
      )}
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
      </Menu>
      {isHistoryOpen && (
        <StockHistory variant={variant} name={name} onClose={() => setIsHistoryOpen(false)} />
      )}
    </li>
  );
}

function StockHistory({
  variant,
  name,
  onClose,
}: {
  variant: string;
  name: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const clock = useClock();
  const query = useQuery(ask("shop.stock_changes", { variant }));
  const say = (count: number | null) => (count === null ? t("stock.endless") : String(count));
  return (
    <Dialog
      open
      title={t("stock.historyOf", { name })}
      description={t("stock.historyHelp")}
      onClose={onClose}
    >
      {query.isPending && <Loading rows={3} />}
      {query.error && <LoadFailed error={query.error} retry={() => query.refetch()} />}
      {query.data?.length === 0 && <Empty title={t("stock.noHistory")} />}
      <ul className="divide-line mt-4 divide-y">
        {query.data?.map(({ from, to, at, by }) => (
          <li key={at} className="flex flex-wrap justify-between gap-x-4 py-2.5">
            <span className="font-medium">
              {say(from)} → {say(to)}
            </span>
            <span className="text-muted-foreground">
              {[by, formatMoment(at, clock)].filter(Boolean).join(", ")}
            </span>
          </li>
        ))}
      </ul>
      <DialogActions>
        <Button onClick={onClose}>{t("common.close")}</Button>
      </DialogActions>
    </Dialog>
  );
}
