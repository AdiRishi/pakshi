import { useRef } from "react";

import type { Action } from "../actions/action.ts";
import { Button } from "../actions/button.tsx";
import { useUi } from "../app/context.ts";

interface BulkBarProps {
  count: number;
  matching: number;
  actions: readonly Action[];
  canSelectMatching: boolean;
  onSelectMatching: () => void;
  onClear: () => void;
}

/** What to do with the rows that somebody chose. */
export function BulkBar({
  count,
  matching,
  actions,
  canSelectMatching,
  onSelectMatching,
  onClear,
}: BulkBarProps) {
  const { texts } = useUi();
  const bar = useRef<HTMLElement>(null);
  return (
    <section
      ref={bar}
      tabIndex={-1}
      aria-label={texts.table.selectedRows}
      className="bg-background border-foreground sticky bottom-0 z-10 flex flex-wrap items-center gap-2 border p-2 ps-3 print:hidden"
    >
      <output className="font-semibold tabular-nums">{texts.table.selected(count)}</output>
      {canSelectMatching && (
        <Button
          variant="quiet"
          label={texts.table.selectMatching(matching)}
          onAction={() => {
            onSelectMatching();
            // The button goes, and somebody with a keyboard goes on from here.
            bar.current?.focus();
          }}
        />
      )}
      <div className="ms-auto flex flex-wrap gap-2">
        {actions.map((action) => (
          <Button key={action.label} {...action} />
        ))}
        <Button variant="quiet" label={texts.table.clearSelection} onAction={onClear} />
      </div>
    </section>
  );
}
