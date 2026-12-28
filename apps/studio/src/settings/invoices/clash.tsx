import { Button, Dialog, Facts } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import type { Change } from "./use-issuer-facts.ts";
import { words } from "./words.ts";

interface ClashProps {
  changes: readonly Change[];
  /** They have seen it, and go on with what they typed. */
  onSeen: () => void;
}

/** Nothing was saved, because something is different from what somebody had before them. */
export function Clash({ changes, onSeen }: ClashProps) {
  const text = useWords(words);
  return (
    <Dialog
      isOpen={changes.length > 0}
      onOpenChange={onSeen}
      title={text.clashTitle}
      description={text.clashWhy}
    >
      <Facts
        items={changes.map(({ label, before, after }) => [
          label,
          <span key={label} className="grid">
            <span className="font-medium">{after || text.empty}</span>
            <span className="text-muted-foreground">{text.wasBefore(before || text.empty)}</span>
          </span>,
        ])}
      />
      <div className="flex justify-end">
        <Button label={text.clashGoOn} variant="solid" onAction={onSeen} />
      </div>
    </Dialog>
  );
}
