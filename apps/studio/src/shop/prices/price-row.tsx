import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

interface PriceRowProps {
  title: string | undefined;
  help: string;
  /** On the right, with something smaller below. */
  end: ReactNode;
  below?: string | null;
  onOpen: () => void;
}

/** One way of delivery or one code, which opens to be changed. */
export const PriceRow = ({ title, help, end, below, onOpen }: PriceRowProps) => (
  <li>
    <button
      type="button"
      onClick={onOpen}
      className="hover:bg-wash in-[li:first-child]:rounded-t-panel in-[li:last-child]:rounded-b-panel flex w-full items-center gap-4 px-(--ui-inset) py-3.5 text-left -outline-offset-2"
    >
      <span className="min-w-0 flex-1">
        <span className="block font-semibold wrap-anywhere">{title}</span>
        <span className="text-muted-foreground block text-pretty">{help}</span>
      </span>
      <span className="shrink-0 text-right">
        {end}
        {below && <span className="text-muted-foreground block text-sm">{below}</span>}
      </span>
      <ChevronRight aria-hidden className="text-control size-4.5 shrink-0" />
    </button>
  </li>
);
