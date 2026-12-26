import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

interface DisclosureProps {
  title: string;
  /** What is in it, in a line that shows while it is closed. */
  summary?: ReactNode;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** Stands at the end of its first line, such as a menu. */
  end?: ReactNode;
  children: ReactNode;
}

/** A part of a page that somebody opens when they need it. */
export const Disclosure = ({
  title,
  summary,
  isOpen,
  onOpenChange,
  end,
  children,
}: DisclosureProps) => (
  <Collapsible open={isOpen} onOpenChange={(next) => onOpenChange(next)}>
    <div className="flex items-center gap-1">
      <CollapsibleTrigger
        data-variant="plain"
        className="group flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 text-start"
      >
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 group-aria-expanded:rotate-90 rtl:not-group-aria-expanded:-scale-x-100"
        />
        <span className="min-w-0 font-semibold text-pretty">{title}</span>
        {!isOpen && (
          <span className="text-muted-foreground min-w-0 flex-1 truncate">{summary}</span>
        )}
      </CollapsibleTrigger>
      {end}
    </div>
    <CollapsiblePanel className="text-foreground">{children}</CollapsiblePanel>
  </Collapsible>
);
