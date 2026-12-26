import { Button, type Happening, Timeline } from "@repo/ui";
import type { ReactNode } from "react";

import type { listDeeds } from "../../deeds/list";
import { useDeeds } from "../../deeds/words";
import { useWords } from "../../words";
import { words } from "./words";

type Deeds = Awaited<ReturnType<typeof listDeeds>>;

/** Lines about who did what, with a way to the earlier ones. */
export function DeedLines({
  label,
  deeds: { items, nextCursor },
  isFirst,
  onCursor,
  children,
}: {
  readonly label: string;
  readonly deeds: Deeds;
  readonly isFirst: boolean;
  /** `null` is the newest page. */
  readonly onCursor: (cursor: string | null) => void;
  readonly children?: ReactNode;
}) {
  const text = useWords(words);
  const describe = useDeeds();
  const lines = items.map(({ id, at, by, deployKey, ...deed }): Happening => ({
    id,
    at: at.getTime(),
    title: describe(deed),
    detail: deployKey === null ? by : text.withKey(by, deployKey),
  }));
  return (
    <div className="grid gap-4">
      {lines.length > 0 ? <Timeline label={label} items={lines} /> : children}
      <div className="flex gap-2">
        {!isFirst && <Button label={text.newest} onAction={() => onCursor(null)} />}
        {nextCursor !== null && (
          <Button label={text.earlier} onAction={() => onCursor(nextCursor)} />
        )}
      </div>
    </div>
  );
}
