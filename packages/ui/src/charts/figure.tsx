import clsx from "clsx";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { ReactNode } from "react";

import { useUi } from "../app/context.ts";

interface FigureProps {
  /** Such as "Sales". */
  label: string;
  /** As people read it, such as "₹1,24,300". */
  value: string;
  change?: {
    /** By how much, such as 0.12 for 12% more. `null` if there was nothing before. */
    readonly by: number | null;
    /** What it is compared with, such as "than last week". */
    readonly than: string;
    /** For a number that should go down, such as returns. */
    readonly isLessBetter?: boolean;
  };
  children?: ReactNode;
}

/** One number, and whether it went up or down. */
export function Figure({ label, value, change, children }: FigureProps) {
  const { language, texts } = useUi();
  const by = change?.by ?? null;
  const isBetter = by !== null && by !== 0 && by > 0 !== (change?.isLessBetter ?? false);
  const Arrow = by !== null && by > 0 ? ArrowUp : ArrowDown;
  return (
    <div data-line className="grid content-start gap-0.5">
      <p className="text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tracking-tight">{value}</p>
      {change && (
        <p className="text-muted-foreground flex flex-wrap items-center gap-x-1">
          {by === null ? (
            texts.chart.nothingBefore
          ) : (
            <>
              <span
                className={clsx(
                  "inline-flex items-center gap-0.5 font-medium",
                  by !== 0 && (isBetter ? "text-success" : "text-destructive"),
                )}
              >
                {by !== 0 && <Arrow aria-hidden className="size-3.5" />}
                {Math.abs(by).toLocaleString(language, {
                  style: "percent",
                  maximumFractionDigits: 0,
                })}
              </span>
              {by === 0 ? texts.chart.same : by > 0 ? texts.chart.more : texts.chart.less}{" "}
              {change.than}
            </>
          )}
        </p>
      )}
      {children}
    </div>
  );
}

/** Figures side by side, with a line between them. */
export const Figures = ({ children }: { children: ReactNode }) => (
  <div className="border-border grid grid-cols-2 gap-x-8 gap-y-5 border-y py-4 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
    {children}
  </div>
);
