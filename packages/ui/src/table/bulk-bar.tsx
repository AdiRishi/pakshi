import { Button as BaseButton } from "@ui-sdk/react/button";

import type { Action } from "../actions/action.ts";
import { Button } from "../actions/button.tsx";
import { useUi } from "../app/context.ts";
import { useNoticesAbove } from "../app/use-notices-above.ts";

interface BulkBarProps {
  id: string;
  count: number;
  matching: number;
  /** The most that anything can be done to at once. */
  most: number;
  actions: readonly Action[];
  canSelectMatching: boolean;
  onSelectMatching: () => void;
  onClear: () => void;
}

/** What to do with the rows that somebody chose. */
export function BulkBar({
  id,
  count,
  matching,
  most,
  actions,
  canSelectMatching,
  onSelectMatching,
  onClear,
}: BulkBarProps) {
  const { texts } = useUi();
  const noticesAbove = useNoticesAbove();
  return (
    <section
      ref={noticesAbove}
      id={id}
      tabIndex={-1}
      aria-label={texts.table.selectedRows}
      className="bg-background border-primary rounded-panel shadow-ui sticky bottom-2 z-10 m-2 flex flex-wrap items-center gap-2 border p-2 ps-3 print:hidden"
    >
      <output className="font-semibold tabular-nums">{texts.table.selected(count)}</output>
      {canSelectMatching && (
        <Button
          variant="quiet"
          label={texts.table.selectMatching(matching)}
          onAction={() => {
            onSelectMatching();
            // The button goes, and somebody with a keyboard goes on from here.
            document.getElementById(id)?.focus();
          }}
        />
      )}
      <div className="ms-auto flex flex-wrap items-center gap-2">
        {count > most ? (
          <p>{texts.table.atMostAtOnce(most)}</p>
        ) : (
          actions.map((action) => <Button key={action.label} {...action} />)
        )}
        <Button variant="quiet" label={texts.table.clearSelection} onAction={onClear} />
      </div>
    </section>
  );
}

/**
 * Leads a keyboard from the top of a long table to the bar below it. Nobody else needs it, so it
 * shows only while it has the focus.
 */
export function ToBar({ barId }: { barId: string }) {
  const { texts } = useUi();
  return (
    <BaseButton
      data-variant="outline"
      className="sr-only focus:not-sr-only focus:absolute focus:start-9 focus:top-1.5 focus:z-10 focus:w-max"
      onClick={() => document.getElementById(barId)?.focus()}
    >
      {texts.table.toActions}
    </BaseButton>
  );
}
