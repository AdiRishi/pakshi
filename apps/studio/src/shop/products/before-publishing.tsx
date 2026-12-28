import { Notice } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import { words } from "./availability-words.ts";
import type { Availability } from "./availability.ts";

/** A variant as it will be once what somebody typed is saved. */
export interface Planned {
  /** Empty for a product that comes in one kind. */
  readonly label: string;
  readonly state: Availability["stock"]["state"];
}

/** What nobody can buy yet although it is published. Nothing if everything can be bought. */
export function BeforePublishing({ planned }: { planned: readonly Planned[] }) {
  const text = useWords(words);
  const waiting = planned.filter(({ state }) => state !== "available");
  if (!waiting.length) return null;
  const isAll = waiting.length === planned.length;
  const isOne = planned.length === 1;
  const names = (some: readonly Planned[]) => some.map(({ label }) => label);
  const uncounted = waiting.filter(({ state }) => state === "uncounted");
  const others = waiting.filter(({ state }) => state !== "uncounted");
  return (
    <Notice tone="waiting" title={isAll ? text.beforeAll : text.before}>
      {uncounted.length > 0 && (
        <p>{isOne ? text.needsCountOne : text.needsCount(names(uncounted))}</p>
      )}
      {others.length > 0 && <p>{isOne ? text.needsStockOne : text.needsStock(names(others))}</p>}
    </Notice>
  );
}
