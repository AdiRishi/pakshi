import clsx from "clsx";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { ReactElement, ReactNode } from "react";

import { TextLink } from "../actions/text-link.tsx";
import { useUi } from "../app/context.ts";

interface FigureProps {
  /** Such as "Sales". */
  label: string;
  /** As people read it, such as "₹1,24,300". Left out where it couldn't be worked out. */
  value?: string | undefined;
  /** Left out where there is nothing to compare with. */
  change?:
    | {
        /** By how much, such as 0.12 for 12% more. */
        readonly by: number;
        /** What it is compared with, such as "than last week". */
        readonly than: string;
        /** For a number that should go down, such as returns. */
        readonly isLessBetter?: boolean;
      }
    | undefined;
  /** Where the label leads, such as to a list of what is counted. */
  link?: ReactElement;
  children?: ReactNode;
}

/** One number, and whether it went up or down. */
export function Figure({ label, value, change, link, children }: FigureProps) {
  const { language, texts } = useUi();
  const percent = Math.round((change?.by ?? 0) * 100);
  const isBetter = percent > 0 !== (change?.isLessBetter ?? false);
  const Arrow = percent > 0 ? ArrowUp : ArrowDown;
  return (
    <div data-line className="grid content-start gap-0.5">
      <p className="text-muted-foreground">
        {link ? <TextLink link={link}>{label}</TextLink> : label}
      </p>
      {value !== undefined && <p className="text-2xl font-semibold tracking-tight">{value}</p>}
      {change && percent === 0 && <p className="text-muted-foreground">{texts.chart.same}</p>}
      {change && percent !== 0 && (
        <p className="text-muted-foreground flex flex-wrap items-center gap-x-1">
          <span
            className={clsx(
              "inline-flex items-center gap-0.5 font-medium",
              isBetter ? "text-success" : "text-destructive",
            )}
          >
            <Arrow aria-hidden className="size-3.5" />
            {(Math.abs(percent) / 100).toLocaleString(language, { style: "percent" })}
          </span>
          {percent > 0 ? texts.chart.more : texts.chart.less} {change.than}
        </p>
      )}
      {children}
    </div>
  );
}

/** Figures side by side, with a line between them. */
export const Figures = ({ children }: { children: ReactNode }) => (
  <div className="border-border grid grid-cols-2 gap-x-8 gap-y-5 border-y py-4 empty:hidden lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
    {children}
  </div>
);
